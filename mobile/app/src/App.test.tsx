import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { rpc } from './lib/rpc';

describe('Godwit Mobile App', () => {
  it('renders unified inbox threads and opens message reader with AI bar', async () => {
    render(<App />);

    // Threads loaded from mock engine
    expect(
      await screen.findByText('Q4 Mobile Launch Readiness & iOS/Android Checklist'),
    ).toBeInTheDocument();

    // Open thread reader
    fireEvent.click(screen.getByText('Q4 Mobile Launch Readiness & iOS/Android Checklist'));

    expect(await screen.findByText('Mobile-Launch-Checklist.pdf')).toBeInTheDocument();
    expect(screen.getByText('AI 总结')).toBeInTheDocument();
    expect(screen.getByText('翻译')).toBeInTheDocument();

    // Trigger AI Summarize streaming
    fireEvent.click(screen.getByText('AI 总结'));
    expect(await screen.findByText(/Android APK 与 iOS 模拟器版本已完成集成/)).toBeInTheDocument();

    // Trigger macOS-style in-place HTML translation (PreserveHTML: true)
    fireEvent.click(screen.getByText('翻译'));
    expect(
      await screen.findByRole('heading', { name: '[译] Q4 Mobile Launch Readiness & iOS/Android Checklist' }),
    ).toBeInTheDocument();
    const frame = screen.getByTitle('Message 1001') as HTMLIFrameElement;
    expect(frame.getAttribute('srcdoc')).toContain('Godwit 移动端 v1.0 发布');
    expect(frame.getAttribute('srcdoc')).not.toContain('Godwit Mobile v1.0 Launch');

    // Toggle back to original text in-place
    fireEvent.click(screen.getAllByText('查看原文')[0]);
    expect(
      await screen.findByRole('heading', { name: 'Q4 Mobile Launch Readiness & iOS/Android Checklist' }),
    ).toBeInTheDocument();
  });

  it('opens drawer, navigates to Wit AI, and supports all settings screens', async () => {
    render(<App />);

    await screen.findByText('Q4 Mobile Launch Readiness & iOS/Android Checklist');

    // Open Drawer and select Saved View (exercises ViewContents.Groups[].Items)
    fireEvent.click(screen.getByLabelText('Open menu'));
    expect(await screen.findByText('alex@godwit.email')).toBeInTheDocument();
    expect(screen.getByText('VIP & Work')).toBeInTheDocument();
    fireEvent.click(screen.getByText('VIP & Work'));
    expect(
      await screen.findByText('Q4 Mobile Launch Readiness & iOS/Android Checklist'),
    ).toBeInTheDocument();

    // Navigate to Wit AI tab
    fireEvent.click(screen.getByText('Wit'));
    expect(await screen.findByText('Morning Inbox Triage')).toBeInTheDocument();

    // Navigate to Settings tab and verify Accounts & AI Model Services (including http:// URL)
    fireEvent.click(screen.getByText('设置'));
    expect(await screen.findByText('邮箱账号')).toBeInTheDocument();
    expect(screen.getByText('AI 与模型服务')).toBeInTheDocument();
    expect(screen.getByText('规则、视图与标签')).toBeInTheDocument();
    expect(screen.getByText('通用、签名与通知')).toBeInTheDocument();

    // Drill into AI & Model Services
    fireEvent.click(screen.getByText('AI 与模型服务'));
    expect(await screen.findByText('http://192.168.1.50:11434/v1')).toBeInTheDocument();
    expect(screen.getByText('隐私脱敏（发送至云端模型前）')).toBeInTheDocument();
  });

  it('opens compose modal and search tab', async () => {
    render(<App />);
    await screen.findByText('Q4 Mobile Launch Readiness & iOS/Android Checklist');

    // Open Compose FAB
    fireEvent.click(screen.getByLabelText('写邮件'));
    expect(await screen.findByText('新邮件')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('关闭'));

    // Search tab
    fireEvent.click(screen.getByText('搜索'));
    const searchInput = await screen.findByLabelText('搜索');
    fireEvent.change(searchInput, { target: { value: 'Invoice' } });

    await waitFor(() => {
      expect(screen.getByText('Invoice #INV-2026-1217 — Cloud GPU Compute')).toBeInTheDocument();
    });
  });

  it('navigates Accounts, Rules/Views/Labels, and General/Notification settings', async () => {
    render(<App />);
    await screen.findByText('Q4 Mobile Launch Readiness & iOS/Android Checklist');

    fireEvent.click(screen.getByText('设置'));

    // Accounts screen (OAuth + Import/Export + IMAP/SMTP)
    fireEvent.click(await screen.findByText('邮箱账号'));
    expect(await screen.findByText('使用 Google (Gmail) 登录')).toBeInTheDocument();
    expect(screen.getByText('导出账号 JSON')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('返回'));

    // Rules, Views & Labels
    fireEvent.click(screen.getByText('规则、视图与标签'));
    expect(await screen.findByText('Auto-label Invoices')).toBeInTheDocument();
    fireEvent.click(screen.getByText('标签'));
    expect(await screen.findByText('Finance')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('返回'));

    // General, Signatures & Notifications
    fireEvent.click(screen.getByText('通用、签名与通知'));
    expect(await screen.findByText('启用后台定时同步')).toBeInTheDocument();
    expect(screen.getByText('Work Default')).toBeInTheDocument();
  });

  it('appends next page threads on pull-up pagination without replacing page 1 and shows end hint', async () => {
    const now = new Date().toISOString();
    const listSpy = vi.spyOn(rpc, 'listThreads').mockImplementation(async (_view, cursor = '') => {
      if (!cursor) {
        return {
          Items: [
            {
              ID: 9101,
              AccountID: 1,
              Subject: 'Page One Thread Subject',
              Snippet: 'First page snippet',
              From: 'Alice <alice@example.com>',
              Count: 1,
              Unread: 1,
              Flagged: 0,
              LastDate: now,
              HasAttachments: false,
            },
          ],
          NextCursor: 'cursor-page-2',
        };
      }
      return {
        Items: [
          {
            ID: 9102,
            AccountID: 1,
            Subject: 'Page Two Thread Subject',
            Snippet: 'Second page snippet',
            From: 'Bob <bob@example.com>',
            Count: 1,
            Unread: 0,
            Flagged: 0,
            LastDate: now,
            HasAttachments: false,
          },
        ],
        NextCursor: '',
      };
    });

    try {
      render(<App />);
      expect(await screen.findByText('Page One Thread Subject')).toBeInTheDocument();
      expect(screen.getByText('上拉加载更多')).toBeInTheDocument();

      // Simulate scrolling near bottom to load page 2
      const scrollEl = screen.getByText('Page One Thread Subject').closest('.overflow-y-auto') as HTMLDivElement;
      Object.defineProperty(scrollEl, 'scrollHeight', { value: 1200, configurable: true });
      Object.defineProperty(scrollEl, 'clientHeight', { value: 600, configurable: true });
      Object.defineProperty(scrollEl, 'scrollTop', { value: 560, configurable: true, writable: true });
      fireEvent.scroll(scrollEl);

      // Both page 1 and page 2 must be present (page 2 appended, NOT replacing page 1!)
      expect(await screen.findByText('Page Two Thread Subject')).toBeInTheDocument();
      expect(screen.getByText('Page One Thread Subject')).toBeInTheDocument();
      expect(await screen.findByText('没有更多邮件了')).toBeInTheDocument();
    } finally {
      listSpy.mockRestore();
    }
  });
});
