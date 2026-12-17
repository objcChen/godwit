import React, { useEffect, useMemo, useState } from 'react';
import { avatarTone, getInitials } from '../lib/format';
import { rpc } from '../lib/rpc';

// Bounded module-level cache so scrolling a long mail list never retries known missing avatars.
const MAX_AVATAR_CACHE = 600;
const avatarStatusCache = new Map<string, 'ok' | 'miss'>();

function setAvatarStatus(key: string, status: 'ok' | 'miss') {
  if (avatarStatusCache.has(key)) {
    avatarStatusCache.delete(key);
  } else if (avatarStatusCache.size >= MAX_AVATAR_CACHE) {
    const oldest = avatarStatusCache.keys().next().value;
    if (oldest !== undefined) avatarStatusCache.delete(oldest);
  }
  avatarStatusCache.set(key, status);
}

export interface SenderAvatarProps {
  /** Display name used for the fallback initial and hash tone (mirrors macOS kit.AvatarImage). */
  name: string;
  /** Raw sender header or email address for `/media/avatar?addr=...`. */
  addr?: string;
  /** Optional specific message ID for `/media/avatar?msg=...` (used in reader). */
  msgId?: number;
  /** Skip remote avatar fetch (e.g. Junk or Fraud messages, matching macOS mail_list.go). */
  skipRemote?: boolean;
  /** Tailwind box sizing class, e.g. 'h-10 w-10 text-sm' or 'h-8 w-8 text-xs'. */
  sizeClass?: string;
  /** Optional extra classes on the outer container. */
  className?: string;
}

export const SenderAvatar: React.FC<SenderAvatarProps> = React.memo(
  ({ name, addr, msgId, skipRemote = false, sizeClass = 'h-10 w-10 text-sm', className = '' }) => {
    const normalizedAddr = (addr || '').trim().toLowerCase();
    const cacheKey = msgId && msgId > 0 ? `msg:${msgId}` : normalizedAddr ? `addr:${normalizedAddr}` : '';

    const avatarUrl = useMemo(() => {
      if (skipRemote || !cacheKey) return '';
      if (avatarStatusCache.get(cacheKey) === 'miss') return '';
      return rpc.buildAvatarUrl(msgId && msgId > 0 ? { msgId } : { addr });
    }, [skipRemote, cacheKey, msgId, addr]);

    const [imgState, setImgState] = useState<'idle' | 'ok' | 'miss'>(() => {
      if (!avatarUrl) return 'miss';
      const cached = avatarStatusCache.get(cacheKey);
      return cached ?? 'idle';
    });

    useEffect(() => {
      if (!avatarUrl) {
        setImgState('miss');
        return;
      }
      const cached = avatarStatusCache.get(cacheKey);
      setImgState(cached ?? 'idle');
    }, [avatarUrl, cacheKey]);

    const tone = avatarTone(name || normalizedAddr || '?');
    const initial = getInitials(name || normalizedAddr);

    return (
      <span
        className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-xl font-medium select-none ${sizeClass} ${
          imgState === 'ok' ? 'bg-white ring-1 ring-black/6 dark:ring-white/10' : tone
        } ${className}`}
      >
        {imgState !== 'ok' && <span aria-hidden="true">{initial}</span>}
        {avatarUrl && imgState !== 'miss' && (
          <img
            src={avatarUrl}
            alt=""
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onLoad={() => {
              if (cacheKey) setAvatarStatus(cacheKey, 'ok');
              setImgState('ok');
            }}
            onError={() => {
              if (cacheKey) setAvatarStatus(cacheKey, 'miss');
              setImgState('miss');
            }}
            className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-150 ${
              imgState === 'ok' ? 'opacity-100' : 'opacity-0'
            }`}
          />
        )}
      </span>
    );
  },
);
SenderAvatar.displayName = 'SenderAvatar';
