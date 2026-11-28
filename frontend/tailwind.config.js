/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    './app/**/*.{js,ts,jsx,tsx,mdx}',
    './components/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        // Cohere Brand Colors (DESIGN.md)
        'cohere-black': '#000000',
        'cohere-primary': '#17171c',
        primary: '#17171c',
        ink: '#212121',
        'deep-green': '#003c33',
        'dark-navy': '#071829',
        'soft-stone': '#eeece7',
        'pale-green': '#edfce9',
        'pale-blue': '#f1f5ff',
        hairline: '#d9d9dd',
        'border-light': '#e5e7eb',
        'card-border': '#f2f2f2',
        muted: '#78716c',
        slate: '#78716c',
        'body-muted': '#57534e',
        'action-blue': '#c2542d',
        'focus-blue': '#d95338',
        coral: '#d95338',
        'cohere-coral': '#d95338',
        'coral-soft': '#ffad9b',
        'form-focus': '#9b60aa',
        error: '#b30000',

        // Warm Light Agent Console Palettes
        'console-bg': '#fbf8f3',
        'console-surface': '#fffdf9',
        'console-elevated': '#f3ede3',
        'console-border': '#e4ddd0',

        // Warm Light surface & text compatibility mappings
        canvas: '#fbf8f3',
        surface: '#fffdf9',
        'surface-1': '#fffdf9',
        'surface-2': '#f3ede3',
        'surface-elevated': '#f3ede3',
        'ink-muted': '#78716c',
        'text-muted': '#78716c',
        'text-secondary': '#57534e',
        border: '#e4ddd0',
      },
      borderRadius: {
        xs: '4px',
        sm: '8px',
        md: '16px',
        lg: '22px',
        xl: '30px',
        pill: '32px',
        full: '9999px',
      },
      letterSpacing: {
        'display-hero': '-1.92px',
        'display-product': '-1.44px',
        'display-section': '-1.2px',
        'mono-label': '0.28px',
        tight: '-0.04em',
      },
      fontFamily: {
        sans: ['var(--font-inter-tight)', 'Inter', '-apple-system', 'BlinkMacSystemFont', 'sans-serif'],
        mono: ['var(--font-jetbrains-mono)', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'Monaco', 'Consolas', 'monospace'],
      }
    },
  },
  plugins: [],
};
