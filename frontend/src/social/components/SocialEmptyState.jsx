import Icon from '../../components/Icon.jsx'

/**
 * A titled empty state with one optional next action.
 */
export function SocialEmptyState({
  icon = 'person',
  title,
  action,
  className = '',
  children,
  ...rest
}) {
  return (
    <div className={`social-empty${className ? ' ' + className : ''}`} {...rest}>
      <span className="social-empty-icon" aria-hidden="true"><Icon name={icon} /></span>
      {title && <h2 className="social-empty-title">{title}</h2>}
      {children && <div className="social-empty-body">{children}</div>}
      {action && <div className="social-empty-action">{action}</div>}
    </div>
  )
}

export default SocialEmptyState
