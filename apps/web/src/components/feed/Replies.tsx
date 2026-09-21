import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Bidi } from '@/components/primitives/Bidi';
import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/primitives/Button';
import { cn } from '@/lib/cn';
import { findForbidden } from '@kudora/shared';
import { autoDir, formatNumber, formatRelativeTime, numericFontClass } from '@/lib/format';
import { toast } from '@/components/primitives/Toast';
import { useAddComment, useComments, useModeration, useRemoveComment } from '@/data/queries';
import { useLocale } from '@/stores/ui';
import { useSessionStore } from '@/stores/session';

/**
 * The reply thread under a recognition.
 *
 * ── Collapsed until asked for ────────────────────────────────────────────────
 *
 * The wall is a reading surface: the message is the product, and a permanently
 * open comment box under every card competes with the sentence it is attached
 * to. So the thread is a button carrying its own count, and nothing is fetched
 * until somebody opens it — twenty cards on screen must not be twenty extra
 * requests for threads nobody is reading.
 *
 * ── The word list is checked here too ────────────────────────────────────────
 *
 * Live, as you type, exactly as the compose box does — and the server checks it
 * again on submit, because anything enforced only in a browser is not enforced.
 * This copy exists to be kind, not to be the guard.
 */
export function Replies({
  recognitionId,
  count,
  className,
}: {
  recognitionId: string;
  count: number;
  className?: string;
}) {
  const { t } = useTranslation();
  const locale = useLocale();
  const mono = numericFontClass(locale);
  const session = useSessionStore((s) => s.session);
  const moderation = useModeration();

  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');

  const comments = useComments(recognitionId, open);
  const add = useAddComment(recognitionId);
  const remove = useRemoveComment(recognitionId);

  const forbidden = findForbidden(draft, moderation.data?.forbiddenWords ?? []);
  const canSend = draft.trim().length > 0 && forbidden.length === 0 && !add.isPending;

  async function submit(): Promise<void> {
    try {
      await add.mutateAsync(draft.trim());
      setDraft('');
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error), { tone: 'danger' });
    }
  }

  return (
    <div className={className}>
      <button
        type="button"
        onClick={() => setOpen((was) => !was)}
        aria-expanded={open}
        className="pressable rounded-pill border border-line px-3 py-1 text-xs font-semibold text-muted-3 hover:text-ink"
      >
        {t('replies.toggle')}
        {count > 0 && <span className={mono}> · {formatNumber(count, locale)}</span>}
      </button>

      {open && (
        <div className="mt-3 border-t border-line-soft pt-3">
          {comments.isPending ? (
            <p className="text-sm text-muted-2">{t('common.loading')}</p>
          ) : (comments.data ?? []).length === 0 ? (
            <p className="text-sm text-muted-2">{t('replies.empty')}</p>
          ) : (
            <ul className="grid gap-3">
              {(comments.data ?? []).map((comment) => (
                <li key={comment.id} className="flex gap-2.5">
                  <Avatar user={comment.user} size={28} />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm">
                      <span className="font-semibold text-ink"><Bidi>{comment.user.displayName}</Bidi></span>
                      <span className="text-muted-2">
                        {' · '}
                        {formatRelativeTime(comment.createdAt, locale)}
                      </span>
                    </p>
                    {/* A reply is a colleague's own words, like the message
                        above it, so it aligns from its own first strong
                        character rather than from the page. */}
                    <p dir="auto" className="text-md text-ink">
                      {comment.body}
                    </p>
                  </div>
                  {comment.user.id === session?.user.id && (
                    <button
                      type="button"
                      className="text-sm text-muted-2 hover:text-danger"
                      onClick={() => remove.mutate(comment.id)}
                    >
                      {t('replies.remove')}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}

          {/*
            `items-stretch` with both controls as DIRECT children of the row.
            The textarea used to sit inside a <label> wrapper, so the flex item
            was the label and the button matched its height rather than the
            field's — five pixels out, and visibly so. The label is gone and the
            accessible name comes from `aria-label` instead.
          */}
          <div className="mt-3 flex items-stretch gap-2">
            <textarea
              dir={autoDir(draft)}
              aria-label={t('replies.placeholder')}
              /*
               * `field-sizing: content` grows the box with what is typed, so a
               * long reply needs neither a drag handle nor an inner scrollbar —
               * the two things a one-line textarea otherwise forces on you.
               */
              className="field min-h-10 flex-1 resize-none [field-sizing:content]"
              rows={1}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder={t('replies.placeholder')}
              maxLength={1000}
            />
            <Button
              className="shrink-0 self-stretch px-4"
              size="sm"
              variant="primary"
              disabled={!canSend}
              onClick={() => void submit()}
            >
              {t('replies.send')}
            </Button>
          </div>
          {forbidden.length > 0 && (
            <p className={cn('mt-1 text-sm text-danger')}>{t('replies.forbidden')}</p>
          )}
        </div>
      )}
    </div>
  );
}
