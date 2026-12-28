import Icon from '../../components/Icon.jsx'

/**
 * A short status or category label. The text carries the meaning; tone only reinforces it.
 */
export function SocialBadge({ tone = 'neutral', icon, className = '', children, ...rest }) {
  return (
    <span className={`social-badge${className ? ' ' + className : ''}`} data-tone={tone} {...rest}>
      {icon && <Icon name={icon} />}
      {children}
    </span>
  )
}

export default SocialBadge
