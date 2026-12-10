/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/**/*.{js,ts,jsx,tsx,mdx}'],
  theme: {
    extend: {
      fontFamily: {
        display: ['var(--font-display)', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        body: ['var(--font-body)', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        // Fraunces, comme l'accueil suppernote.com : mot-symbole et titres seulement.
        brand: ['var(--font-brand)', 'Georgia', 'serif'],
      },
      colors: {
        background: 'hsl(var(--background))',
        foreground: 'hsl(var(--foreground))',
        primary: 'hsl(var(--primary))',
        'primary-foreground': 'hsl(var(--primary-foreground))',
        muted: 'hsl(var(--muted))',
        'muted-foreground': 'hsl(var(--muted-foreground))',
        border: 'hsl(var(--border))',
        ring: 'hsl(var(--ring))',
        // Suppernote brand
        ink: '#0F172A',
        ember: '#EA580C',
        'ember-light': '#FB923C', // ember lisible sur le bleu nuit (contraste AA)
        blue: '#0284C7', // hsl(207 92% 52%) — accent Suppernote
        cream: '#FAF7F2',
      },
    },
  },
  plugins: [],
};
