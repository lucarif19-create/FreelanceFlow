/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: '#0f172a',
        muted: '#64748b',
        line: '#e2e8f0',
        brand: '#2563eb',
      },
      borderRadius: { xl: '12px' },
    },
  },
  plugins: [],
};
