import { cloneElement, isValidElement, useId } from 'react'

/**
 * A label, hint and error wrapper around one existing openGym field.
 * It adds the field id and aria attributes without replacing the app's input components.
 */
export function SocialField({
  id,
  label,
  hint,
  error,
  children,
  className = '',
  ...rest
}) {
  const generatedId = useId()
  const fallbackId = id || generatedId
  const childId = isValidElement(children) && typeof children.props.id === 'string' && children.props.id
    ? children.props.id
    : fallbackId
  const hintId = hint ? `${childId}-hint` : undefined
  const errorId = error ? `${childId}-error` : undefined
  const describedBy = errorId || hintId
  const field = isValidElement(children)
    ? cloneElement(children, {
        id: children.props.id || childId,
        'aria-describedby': children.props['aria-describedby'] || describedBy,
        'aria-invalid': children.props['aria-invalid'] ?? (error ? true : undefined),
      })
    : children

  return (
    <div
      className={`social-field${className ? ' ' + className : ''}`}
      data-invalid={error ? 'true' : undefined}
      {...rest}
    >
      {label && <label className="social-field-label" htmlFor={childId}>{label}</label>}
      {field}
      {error
        ? <p className="social-field-error" id={errorId} role="alert">{error}</p>
        : hint && <p className="social-field-hint" id={hintId}>{hint}</p>}
    </div>
  )
}

export default SocialField
