import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/primitives/Button';
import { toast } from '@/components/primitives/Toast';
import { useRemoveAvatar, useUploadAvatar } from '@/data/queries';
import type { UserSummary } from '@/data/types';

/**
 * Changing your own picture.
 *
 * THE ACCEPT FILTER IS A CONVENIENCE, NOT A CONTROL. `accept="image/png,image/jpeg"`
 * only changes which files the OS picker offers by default; it is trivially bypassed
 * and means nothing to the server, which decides the format from the magic bytes.
 * The size check here is the same kind of thing — it saves a doomed 5MB upload over
 * a phone connection, and the server checks again regardless.
 *
 * WHAT THE COPY HAS TO SAY is that metadata is stripped. People upload photos taken
 * on their phone, those photos carry GPS, and "we removed the location data" is
 * information somebody deserves rather than a detail to keep to ourselves.
 */
export function AvatarUpload({ user }: { user: UserSummary }) {
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement>(null);
  const upload = useUploadAvatar();
  const remove = useRemoveAvatar();
  const [preview, setPreview] = useState<string | null>(null);

  const onFile = (file: File | undefined): void => {
    if (file === undefined) return;

    if (file.size > 2 * 1024 * 1024) {
      // Caught here purely so a doomed upload does not cross the network first.
      toast(t('profile.avatarTooBig', { size: Math.round(file.size / 1024) }));
      return;
    }

    // Shown immediately, replaced by the server's URL on success. If the upload
    // fails the preview is cleared, so the screen never keeps a picture that was
    // never stored.
    const objectUrl = URL.createObjectURL(file);
    setPreview(objectUrl);

    upload.mutate(file, {
      onSuccess: (result) => {
        URL.revokeObjectURL(objectUrl);
        setPreview(null);
        toast(
          result.strippedBytes > 0
            ? t('profile.avatarSavedStripped', { bytes: result.strippedBytes })
            : t('profile.avatarSaved'),
          { tone: 'people' },
        );
      },
      onError: (error: unknown) => {
        URL.revokeObjectURL(objectUrl);
        setPreview(null);
        toast(error instanceof Error ? error.message : t('profile.avatarFailed'));
      },
    });
  };

  return (
    <div className="flex flex-col items-center gap-2">
      {preview === null ? (
        <Avatar user={user} size={80} />
      ) : (
        // Not <Avatar>: this is a local object URL, not a user record, and threading
        // it through the avatar component would mean inventing a fake user.
        <img
          src={preview}
          alt=""
          className="rounded-coin h-20 w-20 object-cover opacity-60"
          width={80}
          height={80}
        />
      )}

      <input
        ref={inputRef}
        type="file"
        // Convenience only. The server decides the format from the bytes.
        accept="image/png,image/jpeg"
        className="sr-only"
        onChange={(e) => {
          onFile(e.target.files?.[0]);
          // Reset, so choosing the same file twice fires a change event again.
          e.target.value = '';
        }}
      />

      <div className="flex items-center gap-1">
        <Button
          size="sm"
          variant="ghost"
          busy={upload.isPending}
          onClick={() => inputRef.current?.click()}
        >
          {user.avatarUrl === null ? t('profile.avatarAdd') : t('profile.avatarChange')}
        </Button>

        {user.avatarUrl !== null && (
          <Button
            size="sm"
            variant="ghost"
            busy={remove.isPending}
            onClick={() =>
              remove.mutate(undefined, {
                onSuccess: () => toast(t('profile.avatarRemoved')),
                onError: (error: unknown) =>
                  toast(error instanceof Error ? error.message : t('profile.avatarFailed')),
              })
            }
          >
            {t('profile.avatarRemove')}
          </Button>
        )}
      </div>

      <p className="text-text-faint max-w-40 text-center text-xs">{t('profile.avatarPrivacy')}</p>
    </div>
  );
}
