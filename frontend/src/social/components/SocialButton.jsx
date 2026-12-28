import Icon from '../../components/Icon.jsx'

/**
 * The social design system's action control.
 * Labels are provided by the caller so social product strings stay in the app's i18n system.
 */
export function SocialButton({
  variant = 'secondary',
  size = 'md',
  icon,
  iconAfter,
  block = false,
  className = '',
  children,
  type = 'button',
  ...rest
}) {
  return (
    <button
      type={type}
      className={`social-button${className ? ' ' + className : ''}`}
      data-variant={variant}
      data-size={size}
      data-block={block ? 'true' : undefined}
      {...rest}
    >
      {icon && <Icon name={icon} />}
      {children != null && <span>{children}</span>}
      {iconAfter && <Icon name={iconAfter} />}
    </button>
  )
}

export default SocialButton
