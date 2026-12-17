import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CUSTOM_EMOJI_MAX_BYTES } from '../../shared/ipc';
import { CUSTOM_NAME, nameFromFile } from '../chat/custom-emoji';
import { useCustomEmoji } from '../chat/useCustomEmoji';
import { useT } from '../i18n';

/** How big a still picture is made: twice what a message shows, for sharp screens. */
const STILL_SIZE = 128;

/**
 * A still picture as a WebP no bigger than STILL_SIZE on its longer side, a
 * few KB. A GIF, or a WebP that may move, goes as it is: a canvas would keep
 * only its first frame.
 */
async function encodeEmoji(file: File): Promise<Uint8Array> {
  if (
    (file.type === 'image/gif' || file.type === 'image/webp') &&
    file.size <= CUSTOM_EMOJI_MAX_BYTES
  ) {
    return new Uint8Array(await file.arrayBuffer());
  }
  if (file.type === 'image/gif') throw new Error('emoji_too_large');
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, STILL_SIZE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('invalid_image');
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (result) => (result ? resolve(result) : reject(new Error('invalid_image'))),
        'image/webp',
        0.9,
      ),
    );
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    bitmap.close();
  }
}

/**
 * Adds one of this server's own emoji (ADR 0057), as Slack does: a picture or
 * a GIF, and the name everyone will type between colons.
 */
export default function AddEmojiDialog({
  onClose,
  onAdded,
}: {
  onClose: () => void;
  /** Called with the new emoji's name once the server has it. */
  onAdded?: (name: string) => void;
}) {
  const t = useT();
  const { byName, refresh } = useCustomEmoji();
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!file) return undefined;
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const clean = name.trim().toLowerCase();
  const taken = byName.has(clean);
  const valid = CUSTOM_NAME.test(clean);

  function pick(picked: File | undefined) {
    if (!picked) return;
    setError(null);
    setFile(picked);
    if (!name) setName(nameFromFile(picked.name));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!file || !valid || taken || saving) return;
    setSaving(true);
    setError(null);
    try {
      const bytes = await encodeEmoji(file);
      if (bytes.length > CUSTOM_EMOJI_MAX_BYTES) throw new Error('emoji_too_large');
      const result = await window.zoia.emoji.add(clean, bytes);
      if (!result.ok) throw new Error(result.error);
      await refresh();
      onAdded?.(clean);
      onClose();
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      setError(
        code === 'emoji_too_large'
          ? t('emoji.add.tooLarge', { kb: CUSTOM_EMOJI_MAX_BYTES / 1024 })
          : code === 'name_taken'
            ? t('emoji.add.taken')
            : code === 'emoji_limit'
              ? t('emoji.add.limit')
              : code === 'invalid_image'
                ? t('emoji.add.invalidImage')
                : t('emoji.add.failed'),
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="picker-backdrop" onMouseDown={onClose}>
      <form
        className="picker add-emoji-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t('emoji.add.title')}
        onMouseDown={(event) => event.stopPropagation()}
        onSubmit={(event) => void submit(event)}
      >
        <h3>{t('emoji.add.title')}</h3>
        <p className="add-emoji-hint">{t('emoji.add.hint')}</p>
        <div className="add-emoji-body">
          <button
            type="button"
            className="add-emoji-drop"
            onClick={() => inputRef.current?.click()}
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault();
              pick(event.dataTransfer.files[0]);
            }}
          >
            {preview ? <img src={preview} alt="" /> : <span>{t('emoji.add.choose')}</span>}
          </button>
          <input
            ref={inputRef}
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp"
            hidden
            onChange={(event) => pick(event.target.files?.[0])}
          />
          <label className="add-emoji-name">
            <span>{t('emoji.add.name')}</span>
            <span className="add-emoji-field">
              <span aria-hidden="true">:</span>
              <input
                value={name}
                maxLength={32}
                autoFocus
                spellCheck={false}
                placeholder="party_parrot"
                onChange={(event) => setName(event.target.value.toLowerCase().replace(/\s/g, '_'))}
              />
              <span aria-hidden="true">:</span>
            </span>
            <small className={clean && (!valid || taken) ? 'error' : undefined}>
              {clean && taken
                ? t('emoji.add.taken')
                : clean && !valid
                  ? t('emoji.add.invalidName')
                  : t('emoji.add.nameHint')}
            </small>
          </label>
        </div>
        {error && (
          <p className="add-emoji-error" role="alert">
            {error}
          </p>
        )}
        <div className="confirm-actions">
          <button type="button" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="submit" className="primary" disabled={!file || !valid || taken || saving}>
            {saving ? t('emoji.add.saving') : t('emoji.add.save')}
          </button>
        </div>
      </form>
    </div>
  );
}
