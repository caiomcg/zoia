import { useState, type InputHTMLAttributes } from 'react';
import { IconEye } from './Player';
import { useT } from '../i18n';

/**
 * A password input that stays masked unless the person asks to see it, with
 * the eye inside the field. The input reserves room on its right for the eye
 * (`.password-field input` in styles.css), so a long password scrolls under
 * the padding instead of running beneath the icon.
 */
export default function PasswordField(props: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  const t = useT();
  const [shown, setShown] = useState(false);
  const label = shown ? t('auth.hidePassword') : t('auth.showPassword');

  return (
    <div className="password-field">
      <input {...props} type={shown ? 'text' : 'password'} />
      <button
        type="button"
        className="password-reveal"
        onClick={() => setShown((value) => !value)}
        // Keep the caret in the field: clicking the eye should not take focus.
        onMouseDown={(event) => event.preventDefault()}
        disabled={props.disabled}
        aria-label={label}
        aria-pressed={shown}
        aria-controls={props.id}
        title={label}
      >
        <IconEye off={shown} />
      </button>
    </div>
  );
}
