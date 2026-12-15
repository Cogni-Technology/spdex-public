/**
 * The masthead: the page's one `h1` and what it does. That spDEX is a community
 * project, which speaks for nobody but itself, is said first in the disclaimer
 * and in the footer of every page.
 */

export function Masthead() {
  return (
    <header className="spdex-masthead" data-testid="masthead">
      <h1 className="spdex-masthead__title">spDEX</h1>
      <p className="spdex-masthead__tagline">Auto-buy SPX, straight to your own wallet.</p>
    </header>
  );
}
