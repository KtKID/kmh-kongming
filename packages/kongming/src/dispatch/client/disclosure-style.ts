/** 孔明传令和记忆注入共用的折叠行样式，由插件按生命周期挂载。 */
export const disclosureStyle = `
  .kmh-letter-row {
    --kmh-letter-ink: light-dark(#884532, #e2a18b);
    --kmh-letter-paper: light-dark(#fbf6ee, #302824);
    --kmh-letter-edge: light-dark(#ead9c8, #584034);
    --kmh-letter-mark: light-dark(#f1e2d2, #47352c);
    --kmh-letter-label: var(--dsw-alias-label-primary, currentColor);
    position: relative;
    min-width: 0;
    border: 1px solid transparent;
    border-radius: 10px;
    color: var(--kmh-letter-label);
  }

  .kmh-letter-row[data-kongming-dispatch] {
    background: var(--kmh-letter-paper);
    border-color: var(--kmh-letter-edge);
  }

  .kmh-letter-row > summary {
    box-sizing: border-box;
    display: grid;
    grid-template-columns: 28px minmax(0, 1fr) auto 16px;
    align-items: center;
    column-gap: 10px;
    min-height: 44px;
    padding: 7px 12px;
    border-radius: 9px;
    cursor: pointer;
    list-style: none;
  }

  .kmh-letter-row > summary::-webkit-details-marker { display: none; }
  .kmh-letter-row > summary:focus-visible {
    outline: 2px solid var(--kmh-letter-ink);
    outline-offset: -2px;
  }

  @media (hover: hover) {
    .kmh-letter-row > summary:hover {
      background: color-mix(in srgb, var(--kmh-letter-ink) 6%, transparent);
    }
  }

  .kmh-letter-mark {
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    border-radius: 7px;
    background: var(--kmh-letter-mark);
    color: var(--kmh-letter-ink);
  }

  .kmh-letter-emblem {
    position: relative;
    box-sizing: border-box;
    display: block;
    width: 13px;
    height: 16px;
    border: 1px solid currentColor;
    border-radius: 2px 3px 2px 2px;
    background:
      linear-gradient(currentColor, currentColor) 3px 4px / 5px 1px no-repeat,
      linear-gradient(currentColor, currentColor) 3px 7px / 4px 1px no-repeat;
  }

  .kmh-letter-emblem::after {
    position: absolute;
    inset-inline-end: -3px;
    inset-block-end: 1px;
    width: 5px;
    height: 5px;
    border: 1px solid var(--kmh-letter-mark);
    border-radius: 50%;
    background: currentColor;
    content: "";
  }

  .kmh-letter-title {
    overflow-wrap: anywhere;
    font-size: var(--dsh-content-font-size-body, 14px);
    font-weight: 600;
    line-height: 1.35;
  }

  .kmh-letter-status {
    grid-column: 3;
    color: var(--dsw-alias-label-secondary, currentColor);
    font-size: var(--dsh-content-font-size-secondary, 12px);
    white-space: nowrap;
  }

  .kmh-letter-status[data-status="running"] { color: var(--kmh-letter-ink); }
  .kmh-letter-chevron {
    grid-column: 4;
    display: grid;
    place-items: center;
    color: var(--dsw-alias-label-secondary, currentColor);
  }

  .kmh-letter-row[open] > summary .kmh-letter-chevron { transform: rotate(90deg); }

  .kmh-letter-row[data-kmh-memory-injection] {
    --kmh-letter-mark: color-mix(in srgb, var(--dsw-alias-label-primary, currentColor) 5%, transparent);
    --kmh-letter-ink: var(--dsw-alias-label-secondary, currentColor);
    color: var(--dsw-alias-label-secondary, currentColor);
  }

  .kmh-letter-row[data-kmh-memory-injection] > summary {
    min-height: 40px;
    padding-block: 5px;
  }

  .kmh-letter-row[data-kmh-memory-injection] .kmh-letter-title {
    font-size: var(--dsh-content-font-size-secondary, 13px);
    font-weight: 400;
  }

  .kmh-letter-body {
    min-width: 0;
    margin: 0 12px;
    padding: 12px 0 14px;
    border-top: 1px solid var(--kmh-letter-edge);
  }

  .kmh-letter-row[data-kmh-memory-injection] .kmh-letter-body {
    margin-inline-start: 50px;
    padding-top: 6px;
    border-top: none;
    overflow-wrap: anywhere;
  }

  .kmh-letter-answer { margin-block-start: 12px; }
`;
