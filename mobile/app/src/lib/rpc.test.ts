import { describe, expect, it, vi } from 'vitest';
import { mobileBridge } from './bridge';
import { GodwitRpcClient, RpcError } from './rpc';

describe('GodwitRpcClient', () => {
  const conn = {
    port: 49152,
    token: 'secret-token-abc',
    platform: 'ios' as const,
    version: '0.1.0-mobile',
    mode: 'native' as const,
  };

  it('sends JSON-RPC 2.0 POST /rpc with Authorization Bearer header', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: [{ ID: 1, Email: 'a@b.com' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const client = new GodwitRpcClient(fetchMock);
    client.setConnection(conn);

    const accounts = await client.listAccounts();
    expect(accounts).toHaveLength(1);
    expect(accounts[0].Email).toBe('a@b.com');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://127.0.0.1:49152/rpc');
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Bearer secret-token-abc');
    expect(JSON.parse(init.body)).toEqual({
      jsonrpc: '2.0',
      id: 1,
      method: 'ListAccounts',
      params: [],
    });
  });

  it('throws RpcError(401) when server rejects token', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 }),
    );
    const client = new GodwitRpcClient(fetchMock);
    client.setConnection(conn);

    await expect(client.listAccounts()).rejects.toMatchObject({
      name: 'RpcError',
      code: 401,
    });
  });

  it('throws RpcError with code and data on JSON-RPC application error', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          error: { code: -32603, message: 'account not found', data: { code: 'account_not_found' } },
        }),
        { status: 200 },
      ),
    );
    const client = new GodwitRpcClient(fetchMock);
    client.setConnection(conn);

    await expect(client.removeAccount(999)).rejects.toBeInstanceOf(RpcError);
  });

  it('parses SSE events from POST /rpc/stream with Bearer header', async () => {
    const ssePayload = [
      'event: open\ndata: {"method":"Ask"}\n\n',
      ': ping\n\n',
      'event: message\ndata: {"Kind":"text","Text":"Hello "}\n\n',
      'event: message\ndata: {"Kind":"text","Text":"Godwit"}\n\n',
      'event: end\ndata: {}\n\n',
    ].join('');

    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(ssePayload));
        controller.close();
      },
    });

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }),
    );

    const client = new GodwitRpcClient(fetchMock);
    client.setConnection(conn);

    const received: Array<{ Kind: string; Text?: string }> = [];
    let opened = false;

    await new Promise<void>((resolve, reject) => {
      client.stream<{ Kind: string; Text?: string }>('Ask', [1, 'Hi'], {
        onOpen: () => {
          opened = true;
        },
        onMessage: (ev) => received.push(ev),
        onError: reject,
        onEnd: resolve,
      });
    });

    expect(opened).toBe(true);
    expect(received).toEqual([
      { Kind: 'text', Text: 'Hello ' },
      { Kind: 'text', Text: 'Godwit' },
    ]);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://127.0.0.1:49152/rpc/stream');
    expect(init.headers.Authorization).toBe('Bearer secret-token-abc');
  });

  it('builds authenticated /media/image and /media/attachment URLs', () => {
    const client = new GodwitRpcClient();
    client.setConnection(conn);

    const imgUrl = client.buildImageUrl('https://cdn.example.com/pic.png');
    expect(imgUrl).toContain('http://127.0.0.1:49152/media/image?');
    expect(imgUrl).toContain('token=secret-token-abc');
    expect(imgUrl).toContain('url=https%3A%2F%2Fcdn.example.com%2Fpic.png');

    const attUrl = client.buildAttachmentUrl(42, true);
    expect(attUrl).toBe('http://127.0.0.1:49152/media/attachment?id=42&token=secret-token-abc&download=1');
  });

  it('uploads attachment files to POST /media/upload with Bearer header', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          path: '/cache/uploads/1/test.txt',
          filename: 'test.txt',
          size: 5,
          contentType: 'text/plain',
        }),
        { status: 200 },
      ),
    );
    const client = new GodwitRpcClient(fetchMock);
    client.setConnection(conn);

    const file = new File(['hello'], 'test.txt', { type: 'text/plain' });
    const uploaded = await client.uploadFile(file);
    expect(uploaded.path).toBe('/cache/uploads/1/test.txt');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://127.0.0.1:49152/media/upload');
    expect(init.headers.Authorization).toBe('Bearer secret-token-abc');
  });

  it('rebinds native connection info once on transient loopback network failure', async () => {
    const refreshedConn = {
      ...conn,
      port: 51234,
      token: 'fresh-token-xyz',
    };
    const spy = vi.spyOn(mobileBridge, 'getConnectionInfo').mockResolvedValueOnce(refreshedConn);
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ jsonrpc: '2.0', id: 2, result: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

    const client = new GodwitRpcClient(fetchMock);
    client.setConnection(conn);

    const accounts = await client.listAccounts();
    expect(accounts).toEqual([]);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toBe('http://127.0.0.1:51234/rpc');
    expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe('Bearer fresh-token-xyz');
    spy.mockRestore();
  });
});
