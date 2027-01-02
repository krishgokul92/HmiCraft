/** ↑ and ↓ of a group, a button or a step in the window of the client demo (07 § 7.25). */
export function Movers({
  what,
  first,
  last,
  disabled,
  move,
}: {
  what: string;
  first: boolean;
  last: boolean;
  disabled: boolean;
  move(by: -1 | 1): void;
}) {
  return (
    <span className="cd-movers">
      <button
        type="button"
        className="icon-btn"
        aria-label={`Move ${what} up`}
        title="Move up"
        disabled={disabled || first}
        onClick={() => move(-1)}
      >
        ↑
      </button>
      <button
        type="button"
        className="icon-btn"
        aria-label={`Move ${what} down`}
        title="Move down"
        disabled={disabled || last}
        onClick={() => move(1)}
      >
        ↓
      </button>
    </span>
  );
}
