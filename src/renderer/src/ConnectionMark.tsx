interface Props {
  name: string
  current: boolean
  onUse(name: string): void
}

/** The circle in front of a database connection. It is filled for the one SQL goes to. */
export function ConnectionMark({ name, current, onUse }: Props): React.JSX.Element {
  return (
    <button
      className="connection-mark"
      role="radio"
      aria-checked={current}
      aria-label={`Run SQL on ${name}`}
      title={current ? `SQL runs on ${name}` : `Run SQL on ${name}`}
      onClick={() => current || onUse(name)}
    />
  )
}
