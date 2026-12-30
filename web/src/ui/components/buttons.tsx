import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { cx } from '../core/cx';
import { ButtonGlyph, type IconName } from '../icons/Icon';

type Native = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type'>;

export type ButtonVariant = 'neutral' | 'brand' | 'outline-brand' | 'base' | 'destructive' | 'text-destructive' | 'success' | 'inverse';

export interface ButtonProps extends Native {
  readonly variant?: ButtonVariant;
  readonly icon?: IconName;
  readonly iconPosition?: 'left' | 'right';
  readonly stretch?: boolean;
  /** "large": a big button that fills its place. */
  readonly size?: 'normal' | 'large';
  readonly type?: 'button' | 'submit' | 'reset';
}

const VARIANT: Record<ButtonVariant, string> = {
  base: '', neutral: 'slds-button_neutral', brand: 'slds-button_brand', 'outline-brand': 'slds-button_outline-brand', destructive: 'slds-button_destructive',
  'text-destructive': 'slds-button_text-destructive', success: 'slds-button_success', inverse: 'slds-button_inverse',
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'neutral', icon, iconPosition = 'left', stretch, size = 'normal', type = 'button', className, children, ...rest }, ref,
) {
  return (
    <button ref={ref} type={type} className={cx('slds-button', VARIANT[variant], stretch && 'slds-button_stretch', size === 'large' && 'sf-button_large', className)} {...rest}>
      {icon && iconPosition === 'left' ? <ButtonGlyph name={icon} className="slds-button__icon_left" /> : null}
      {children}
      {icon && iconPosition === 'right' ? <ButtonGlyph name={icon} className="slds-button__icon_right" /> : null}
    </button>
  );
});

/** Buttons joined into one pill, as in a record's header. Put Button, ButtonIcon and MenuButton inside. */
export function ButtonGroup({ label, className, children }: { readonly label?: string; readonly className?: string; readonly children: ReactNode }) {
  return <div className={cx('slds-button-group sf-button-group', className)} role="group" aria-label={label}>{children}</div>;
}

export interface ButtonIconProps extends Native {
  readonly icon: IconName;
  /** What the button does; read out and shown on hover. */
  readonly label: string;
  /** bare: only the icon. border: a round outline. border-filled: outline on white. container: round, no outline. */
  readonly variant?: 'bare' | 'container' | 'border' | 'border-filled' | 'brand' | 'inverse' | 'bare-inverse';
  readonly size?: 'xx-small' | 'x-small' | 'small' | 'medium' | 'large';
  /** For a button that stays pressed. */
  readonly selected?: boolean;
  readonly type?: 'button' | 'submit';
  /** Adds a small arrow beside an icon that opens a menu. */
  readonly more?: boolean;
}

const ICON_VARIANT: Record<NonNullable<ButtonIconProps['variant']>, string> = {
  bare: 'slds-button_icon-bare', container: 'slds-button_icon-container', border: 'slds-button_icon-border', 'border-filled': 'slds-button_icon-border-filled',
  brand: 'slds-button_icon-brand', inverse: 'slds-button_icon-border-inverse', 'bare-inverse': 'slds-button_icon-inverse',
};

export const ButtonIcon = forwardRef<HTMLButtonElement, ButtonIconProps>(function ButtonIcon(
  { icon, label, variant = 'bare', size = 'medium', selected, more, type = 'button', className, title, ...rest }, ref,
) {
  const box = variant === 'bare' || variant === 'bare-inverse' ? null : size === 'medium' || size === 'large' ? null : `slds-button_icon-${size}`;
  const glyph = variant === 'bare' || variant === 'bare-inverse' ? { 'xx-small': 'slds-button__icon_x-small', 'x-small': 'slds-button__icon_x-small', small: 'slds-button__icon_small', medium: null, large: 'slds-button__icon_large' }[size] : null;
  return (
    <button
      ref={ref} type={type} title={title ?? label} aria-pressed={selected}
      className={cx('slds-button slds-button_icon', ICON_VARIANT[variant], more && 'slds-button_icon-more', box, selected && 'slds-is-selected', className)}
      {...rest}
    >
      <ButtonGlyph name={icon} className={glyph ?? undefined} />
      {more ? <ButtonGlyph name="utility:down" className="slds-button__icon_x-small slds-m-left_xx-small" /> : null}
      <span className="slds-assistive-text">{label}</span>
    </button>
  );
});
