import React, { useEffect, useState } from 'react';
import aolIcon from '../assets/brands/aol.png';
import dingtalkIcon from '../assets/brands/dingtalk.png';
import exmailIcon from '../assets/brands/exmail.png';
import fastmailIcon from '../assets/brands/fastmail.png';
import feishuIcon from '../assets/brands/feishu.png';
import gmailIcon from '../assets/brands/gmail.png';
import icloudIcon from '../assets/brands/icloud.png';
import larkIcon from '../assets/brands/lark.png';
import netease126Icon from '../assets/brands/netease126.png';
import netease163Icon from '../assets/brands/netease163.png';
import outlookIcon from '../assets/brands/outlook.png';
import qqIcon from '../assets/brands/qq.png';
import yahooIcon from '../assets/brands/yahoo.png';
import { avatarTone, getInitials } from '../lib/format';
import { rpc } from '../lib/rpc';
import type { Account } from '../types/godwit';

// Exact brand marks matching macOS internal/icons/brands/*.png
const BRAND_MARKS: Record<string, string> = {
  aol: aolIcon,
  dingtalk: dingtalkIcon,
  exmail: exmailIcon,
  fastmail: fastmailIcon,
  feishu: feishuIcon,
  gmail: gmailIcon,
  google: gmailIcon,
  icloud: icloudIcon,
  lark: larkIcon,
  netease126: netease126Icon,
  '126': netease126Icon,
  netease163: netease163Icon,
  '163': netease163Icon,
  outlook: outlookIcon,
  microsoft: outlookIcon,
  qq: qqIcon,
  yahoo: yahooIcon,
};

function inferBrandId(acc: Account): string {
  const icon = (acc.Icon || '').trim();
  if (icon.startsWith('brand:')) {
    const id = icon.slice('brand:'.length).trim().toLowerCase();
    if (BRAND_MARKS[id]) return id;
  }
  const prov = (acc.Provider || '').trim().toLowerCase();
  if (BRAND_MARKS[prov]) return prov;

  const domain = (acc.Email || '').split('@')[1]?.trim().toLowerCase() ?? '';
  if (domain === 'gmail.com' || domain === 'googlemail.com') return 'gmail';
  if (domain === 'qq.com' || domain === 'vip.qq.com' || domain === 'foxmail.com') return 'qq';
  if (domain === '163.com' || domain === 'vip.163.com') return 'netease163';
  if (domain === '126.com' || domain === 'vip.126.com' || domain === 'yeah.net') return 'netease126';
  if (domain === 'outlook.com' || domain === 'hotmail.com' || domain === 'live.com' || domain === 'msn.com') {
    return 'outlook';
  }
  if (domain === 'icloud.com' || domain === 'me.com' || domain === 'mac.com') return 'icloud';
  if (domain === 'yahoo.com' || domain.startsWith('yahoo.')) return 'yahoo';
  if (domain === 'fastmail.com' || domain === 'fastmail.fm') return 'fastmail';
  if (domain === 'aol.com') return 'aol';

  const host = (acc.Receiving?.Host || '').toLowerCase();
  if (host.includes('exmail.qq.com')) return 'exmail';
  if (host.includes('qq.com')) return 'qq';
  if (host.includes('gmail.com')) return 'gmail';
  if (host.includes('office365.com') || host.includes('outlook')) return 'outlook';
  if (host.includes('163.com')) return 'netease163';
  if (host.includes('126.com')) return 'netease126';
  if (host.includes('dingtalk')) return 'dingtalk';
  if (host.includes('feishu')) return 'feishu';
  if (host.includes('larksuite')) return 'lark';
  return '';
}

export interface AccountAvatarProps {
  account: Account;
  sizeClass?: string;
  className?: string;
}

/**
 * Mirrors macOS `app/sync_status.go` `accountIcon`:
 * 1. User-uploaded custom icon (`image:<n>` via `/media/account-icon`)
 * 2. Official mail provider brand mark PNG (Gmail, QQ, 163, Outlook, Exmail, iCloud, ...)
 * 3. Tinted single-initial fallback tile
 */
export const AccountAvatar: React.FC<AccountAvatarProps> = React.memo(
  ({ account, sizeClass = 'h-6 w-6 text-[11px]', className = '' }) => {
    const isCustomImage = (account.Icon || '').startsWith('image:');
    const customUrl = isCustomImage ? rpc.buildAccountIconUrl(account.ID) : '';
    const [customFailed, setCustomFailed] = useState(false);

    useEffect(() => {
      setCustomFailed(false);
    }, [account.ID, account.Icon]);

    const brandId = inferBrandId(account);
    const brandSrc = brandId ? BRAND_MARKS[brandId] : '';
    const imgSrc = customUrl && !customFailed ? customUrl : brandSrc;

    if (imgSrc) {
      return (
        <span
          className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white p-0.5 ring-1 ring-black/8 dark:ring-white/15 select-none ${sizeClass} ${className}`}
        >
          <img
            src={imgSrc}
            alt=""
            decoding="async"
            onError={() => {
              if (customUrl && !customFailed) setCustomFailed(true);
            }}
            className="h-full w-full object-contain"
          />
        </span>
      );
    }

    const label = account.Alias || account.Email;
    return (
      <span
        className={`inline-flex shrink-0 items-center justify-center rounded-lg font-semibold select-none ${sizeClass} ${avatarTone(
          label,
        )} ${className}`}
      >
        {getInitials(label)}
      </span>
    );
  },
);
AccountAvatar.displayName = 'AccountAvatar';
