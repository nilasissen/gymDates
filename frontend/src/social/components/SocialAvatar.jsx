import Icon from '../../components/Icon.jsx'

function initialOf(name) {
  const first = Array.from(String(name ?? '').trim())[0]
  return first ? first.toLocaleUpperCase() : ''
}

/**
 * A profile image with an initial and icon fallback.
 * `decorative` is for an avatar already named by adjacent visible text.
 */
export function SocialAvatar({
  name = '',
  src = null,
  alt,
  size = 'md',
  status = null,
  statusLabel = null,
  decorative = false,
  className = '',
  ...rest
}) {
  const statusText = statusLabel ?? (status == null ? null : String(status))
  const label = [alt ?? name, statusText].filter(Boolean).join(', ')
  return (
    <span
      className={`social-avatar${className ? ' ' + className : ''}`}
      data-size={size}
      data-status={status || undefined}
      role={!decorative && label ? 'img' : undefined}
      aria-label={!decorative && label ? label : undefined}
      aria-hidden={decorative || undefined}
      {...rest}
    >
      {src
        ? <img src={src} alt="" loading="lazy" decoding="async" />
        : <span className="social-avatar-fallback" aria-hidden="true">{initialOf(name) || <Icon name="person" />}</span>}
      {status != null && <span className="social-avatar-presence" aria-hidden="true" />}
    </span>
  )
}

export default SocialAvatar
