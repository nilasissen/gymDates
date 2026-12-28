import { SocialAvatar } from './SocialAvatar.jsx'

/**
 * A reusable person row for profiles, friend lists and discovery.
 * The avatar is decorative here because the name is visible beside it.
 */
export function SocialPersonRow({
  name,
  meta,
  avatar,
  avatarStatus,
  avatarStatusLabel,
  children,
  className = '',
  ...rest
}) {
  const statusText = avatarStatusLabel ?? (avatarStatus == null ? null : String(avatarStatus))
  return (
    <div className={`social-person-row${className ? ' ' + className : ''}`} {...rest}>
      <SocialAvatar
        name={name}
        src={avatar}
        size="md"
        status={avatarStatus}
        decorative
      />
      <div className="social-person-copy">
        <span className="social-person-name">{name}</span>
        {meta && <span className="social-person-meta">{meta}</span>}
      </div>
      {statusText && <span className="vh">{statusText}</span>}
      {children != null && <div className="social-person-actions">{children}</div>}
    </div>
  )
}

export default SocialPersonRow
