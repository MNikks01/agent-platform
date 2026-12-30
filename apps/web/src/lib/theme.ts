/** Kept in a cookie so the server sends the right colours and the page does not flash. */
export function switchTheme() {
  const { dataset } = document.documentElement;
  dataset.theme = dataset.theme === 'light' ? 'dark' : 'light';
  document.cookie = `theme=${dataset.theme}; path=/; max-age=31536000; samesite=lax`;
}

/** For drawings that cannot use CSS: calls back at once and after every change of theme. */
export function followTheme(apply: (colour: (token: string) => string) => void): () => void {
  const read = () => {
    const styles = getComputedStyle(document.documentElement);
    apply((token) => styles.getPropertyValue(`--${token}`).trim());
  };
  read();
  const observer = new MutationObserver(read);
  observer.observe(document.documentElement, { attributeFilter: ['data-theme'] });
  return () => observer.disconnect();
}
