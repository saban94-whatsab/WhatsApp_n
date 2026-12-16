import React, {useEffect, useMemo, useState} from 'react';
import {sanitizeContactAvatarUrl} from '../services/firestoreWorkspace';

interface ContactAvatarProps {
  name: string;
  avatarUrl?: string;
  sizeClass?: string;
  roundedClass?: string;
  toneClass?: string;
  className?: string;
}

export function getContactInitials(name: string): string {
  const clean = String(name || '').trim();
  if (!clean) return '?';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  return `${parts[0][0] || ''}${parts[1][0] || ''}`.toUpperCase();
}

export const ContactAvatar: React.FC<ContactAvatarProps> = ({
  name,
  avatarUrl,
  sizeClass = 'h-10 w-10 text-sm',
  roundedClass = 'rounded-full',
  toneClass = 'border-[#CBD5E1] bg-[#075E54]/10 text-[#075E54]',
  className = '',
}) => {
  const normalizedUrl = useMemo(() => sanitizeContactAvatarUrl(avatarUrl), [avatarUrl]);
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [normalizedUrl]);

  const showImage = Boolean(normalizedUrl && !imgError);

  return (
    <div
      className={`relative flex shrink-0 items-center justify-center overflow-hidden border font-bold select-none ${sizeClass} ${roundedClass} ${
        showImage ? 'border-[#CBD5E1] bg-slate-100' : toneClass
      } ${className}`}
      aria-hidden="true"
    >
      {showImage ? (
        <img
          src={normalizedUrl}
          alt={name || 'תמונת פרופיל'}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <span>{getContactInitials(name)}</span>
      )}
    </div>
  );
};
