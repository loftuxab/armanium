import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Button, FieldError, Label, TextArea, TextField } from 'react-aria-components';
import { reasonText } from '../actions/batch';
import { ActionDialog } from '../actions/dialogs';
import { writeError } from '../actions/errors';
import { refreshNode } from '../actions/mutations';
import { useAuth } from '../auth/AuthContext';
import { addComment, COMMENTS_PAGE_SIZE, deleteComment, updateComment, type AppComment } from '../api/comments';
import type { AppNode } from '../api/nodes';
import { ShowMore } from '../browse/ShowMore';
import { formatDateTime } from '../format';
import { queryKeys, useComments } from '../hooks/queries';
import { useLanguage, useT } from '../i18n';
import type { Messages } from '../i18n/en';
import { useNotify } from '../notifications';
import { commentActions, commentText, mayComment } from './commentRules';
import { UserLink } from '../people/UserLink';

/** The tab's name, with the number of comments once known: "Comments (3)". */
export function CommentsTabLabel({ node }: { node: AppNode }) {
  const t = useT();
  const total = useComments(node.id).data?.pages[0]?.totalItems;
  return <>{total === undefined ? t('tabComments') : t('tabCommentsCount', { count: String(total) })}</>;
}

/** Reports a refused comment change and reloads the comments and the node (rights may have changed). */
function useCommentFailed(node: AppNode) {
  const t = useT();
  const notify = useNotify();
  const qc = useQueryClient();
  return (error: unknown, key: keyof Messages) => {
    const kind = writeError(error);
    // Editing or deleting: a 404 means the comment itself is gone (or its node, and the comment with it).
    const reason = kind === 'notFound' && key !== 'commentAddFailed' ? t('reasonCommentGone') : reasonText(t, kind, node.isFolder);
    notify({ kind: 'error', text: t(key, { reason }) });
    void qc.invalidateQueries({ queryKey: queryKeys.comments(node.id) });
    void refreshNode(qc, node);
  };
}

/** A comment field: an empty one is refused with the reason under it, and the field gets focus. */
function CommentField({ label, value, onChange, missing, autoFocus, onEscape, inputRef }: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  missing: boolean;
  autoFocus?: boolean;
  onEscape?: () => void;
  inputRef: React.Ref<HTMLTextAreaElement>;
}) {
  const t = useT();
  return (
    <TextField className="field" value={value} onChange={onChange} isInvalid={missing} validationBehavior="aria">
      <Label>{label}</Label>
      <TextArea
        ref={inputRef}
        rows={3}
        autoFocus={autoFocus}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && onEscape) {
            e.stopPropagation();
            onEscape();
          }
        }}
      />
      <FieldError className="field-error">{t('commentRequired')}</FieldError>
    </TextField>
  );
}

function AddComment({ node }: { node: AppNode }) {
  const t = useT();
  const notify = useNotify();
  const qc = useQueryClient();
  const failed = useCommentFailed(node);
  const field = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState('');
  const [missing, setMissing] = useState(false);
  const add = useMutation({ mutationFn: (content: string) => addComment(node.id, content) });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (add.isPending) return; // not disabled: that would drop keyboard focus
    if (!text.trim()) {
      setMissing(true);
      field.current?.focus();
      return;
    }
    try {
      await add.mutateAsync(text.trim());
      setText('');
      setMissing(false);
      notify({ kind: 'success', text: t('commentAdded') });
      await qc.invalidateQueries({ queryKey: queryKeys.comments(node.id) });
    } catch (error) {
      failed(error, 'commentAddFailed');
    }
  };

  return (
    <form className="comment-form" onSubmit={(e) => void submit(e)} noValidate>
      <CommentField label={t('commentAddLabel')} value={text} onChange={setText} missing={missing && !text.trim()} inputRef={field} />
      <div>
        <Button type="submit" className="btn btn-primary">{t('commentAddButton')}</Button>
      </div>
    </form>
  );
}

function CommentItem({ node, comment, onDelete }: { node: AppNode; comment: AppComment; onDelete: (from: HTMLElement) => void }) {
  const t = useT();
  const userId = useAuth().user?.id ?? null;
  const { language } = useLanguage();
  const notify = useNotify();
  const qc = useQueryClient();
  const failed = useCommentFailed(node);
  const row = useRef<HTMLLIElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const returnFocus = useRef(false);
  const save = useMutation({ mutationFn: (content: string) => updateComment(node.id, comment.id, content) });
  const date = formatDateTime(comment.createdAt, language);
  const vars = { author: comment.author, date };
  const actions = commentActions(comment, node, userId);

  // Back on the Edit button once editing ends.
  useEffect(() => {
    if (editing === null && returnFocus.current) {
      returnFocus.current = false;
      editButton.current?.focus();
    }
  }, [editing]);

  const stop = () => {
    returnFocus.current = true;
    setEditing(null);
    setMissing(false);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (save.isPending || editing === null) return;
    if (!editing.trim()) {
      setMissing(true);
      field.current?.focus();
      return;
    }
    try {
      await save.mutateAsync(editing.trim());
      notify({ kind: 'success', text: t('commentSaved') });
      await qc.invalidateQueries({ queryKey: queryKeys.comments(node.id) });
      stop();
    } catch (error) {
      if (writeError(error) === 'notFound') {
        // The reload removes this comment, Edit button and all: focus the next comment (else the one
        // before, else the add field, else the tab panel) rather than <body>.
        const li = row.current;
        const panel = li?.closest<HTMLElement>('.tab-panel');
        const target = [li?.nextElementSibling, li?.previousElementSibling, panel?.querySelector('.comment-form textarea'), panel]
          .find((el): el is HTMLElement => el instanceof HTMLElement && !li?.contains(el));
        target?.focus();
        setEditing(null);
        setMissing(false);
      } else {
        stop();
      }
      failed(error, 'commentSaveFailed');
    }
  };

  return (
    <li ref={row} className="comment" tabIndex={-1} data-comment={comment.id}>
      <div className="comment-head">
        <span className="comment-author"><UserLink id={comment.authorId} name={comment.author} /></span>
        <span className="muted">{comment.edited ? `${date} · ${t('commentEdited')}` : date}</span>
      </div>
      {editing !== null ? (
        <form className="comment-form" onSubmit={(e) => void submit(e)} noValidate>
          <CommentField
            label={t('commentEditField')}
            value={editing}
            onChange={setEditing}
            missing={missing && !editing.trim()}
            autoFocus
            onEscape={stop}
            inputRef={field}
          />
          <div className="dialog-buttons">
            <Button className="btn" onPress={stop}>{t('cancel')}</Button>
            <Button type="submit" className="btn btn-primary">{t('save')}</Button>
          </div>
        </form>
      ) : (
        <>
          {/* Untrusted: always text, never markup. */}
          <p className="comment-text">{commentText(comment.content)}</p>
          {actions.length > 0 && (
            <div className="version-actions">
              {actions.includes('edit') && (
                <Button ref={editButton} className="btn" aria-label={t('commentEditLabel', vars)} onPress={() => setEditing(commentText(comment.content))}>
                  {t('commentEdit')}
                </Button>
              )}
              {actions.includes('delete') && (
                <Button className="btn" aria-label={t('commentDeleteLabel', vars)} onPress={(e) => onDelete(e.target as HTMLElement)}>
                  {t('actionDelete')}
                </Button>
              )}
            </div>
          )}
        </>
      )}
    </li>
  );
}

function DeleteCommentDialog({ node, comment, onClose }: { node: AppNode; comment: AppComment; onClose: (deleted: boolean) => void }) {
  const t = useT();
  const notify = useNotify();
  const qc = useQueryClient();
  const failed = useCommentFailed(node);
  const remove = useMutation({ mutationFn: () => deleteComment(node.id, comment.id) });
  const confirm = async () => {
    if (remove.isPending) return;
    try {
      await remove.mutateAsync();
      notify({ kind: 'success', text: t('commentDeleted') });
      await qc.invalidateQueries({ queryKey: queryKeys.comments(node.id) });
      onClose(true);
    } catch (error) {
      onClose(true); // the comment may be gone; the list is reloaded
      failed(error, 'commentDeleteFailed');
    }
  };
  return (
    <ActionDialog title={t('commentDeleteTitle', { author: comment.author })} busy={remove.isPending} onClose={() => onClose(false)} alert>
      <p>{t('commentDeleteText', { name: node.name })}</p>
      <div className="dialog-buttons">
        <Button className="btn" onPress={() => onClose(false)}>{t('cancel')}</Button>
        <Button className="btn btn-danger" onPress={() => void confirm()}>{t('actionDelete')}</Button>
      </div>
    </ActionDialog>
  );
}

/**
 * The Comments tab of a document or folder: newest first, ten at a time; add (with update permission
 * on the node), and edit and delete each comment as the repository allows for it. Comment text is
 * shown as plain text only.
 */
export function CommentList({ node }: { node: AppNode }) {
  const t = useT();
  const userId = useAuth().user?.id ?? null;
  const comments = useComments(node.id);
  const [deleting, setDeleting] = useState<{ comment: AppComment; from: HTMLElement } | null>(null);
  const items = comments.data?.pages.flatMap((p) => p.items) ?? [];
  const total = comments.data?.pages[0]?.totalItems ?? 0;

  const closeDelete = (deleted: boolean) => {
    const current = deleting;
    setDeleting(null);
    if (!current) return;
    // The comment's row goes away: focus the next comment (else the one before, else the add field).
    const li = current.from.closest('li');
    const panel = current.from.closest<HTMLElement>('.tab-panel');
    const neighbour = deleted ? ((li?.nextElementSibling ?? li?.previousElementSibling) as HTMLElement | null) : null;
    setTimeout(() =>
      requestAnimationFrame(() => {
        const add = panel?.querySelector<HTMLElement>('.comment-form textarea');
        const target = [deleted ? null : current.from, neighbour, add, panel].find((el) => el?.isConnected);
        target?.focus();
      }),
    );
  };

  return (
    <>
      {mayComment(node, userId) ? <AddComment node={node} /> : <p className="muted">{t('commentsReadOnly')}</p>}
      {comments.isPending ? (
        <p className="muted" role="status">{t('loading')}</p>
      ) : comments.isError ? (
        <p className="state-error" role="alert">{t('loadError')}</p>
      ) : items.length === 0 ? (
        <p className="muted">{t('commentsNone')}</p>
      ) : (
        <ol className="comment-list" aria-label={t('commentsList')}>
          {items.map((c) => (
            <CommentItem key={c.id} node={node} comment={c} onDelete={(from) => setDeleting({ comment: c, from })} />
          ))}
        </ol>
      )}
      {total > COMMENTS_PAGE_SIZE && (
        <ShowMore
          shown={items.length}
          total={total}
          hasMore={comments.hasNextPage}
          loading={comments.isFetchingNextPage}
          onMore={() => void comments.fetchNextPage()}
        />
      )}
      {deleting && <DeleteCommentDialog node={node} comment={deleting.comment} onClose={closeDelete} />}
    </>
  );
}
