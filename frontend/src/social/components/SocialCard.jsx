/**
 * A social surface. `as` lets the caller choose the semantic element without duplicating styles.
 */
export function SocialCard({
  as: Tag = 'div',
  tone = 'default',
  padding = 'regular',
  className = '',
  children,
  ...rest
}) {
  return (
    <Tag
      className={`social-card${className ? ' ' + className : ''}`}
      data-tone={tone}
      data-padding={padding}
      {...rest}
    >
      {children}
    </Tag>
  )
}

export default SocialCard
