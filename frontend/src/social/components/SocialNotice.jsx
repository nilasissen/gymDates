import Icon from '../../components/Icon.jsx'

/**
 * A non-modal privacy, safety or product message.
 * A caller can pass role="alert" when the message appears in response to a live change.
 */
export function SocialNotice({
  tone = 'info',
  icon = 'info',
  title,
  className = '',
  children,
  ...rest
}) {
  return (
    <div className={`social-notice${className ? ' ' + className : ''}`} data-tone={tone} {...rest}>
      <span className="social-notice-icon" aria-hidden="true"><Icon name={icon} /></span>
      <div className="social-notice-copy">
        {title && <div className="social-notice-title">{title}</div>}
        {children && <div className="social-notice-body">{children}</div>}
      </div>
    </div>
  )
}

export default SocialNotice
