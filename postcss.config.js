module.exports = {
  plugins: {
    tailwindcss: {},
    autoprefixer: {},
    // Старый Chrome (экран в машине) не знает inset и aspect-ratio — снимки там схлопывались.
    [require.resolve('./scripts/postcss-old-chrome.js')]: {},
  },
}
