tailwind.config = {
  theme: {
    extend: {
      colors: {
        linen: '#FAF7F2',
        linenDark: '#F1ECE1',
        charcoal: '#2C2A29',
        warmGray: '#6E6964',
        sage: {
          DEFAULT: '#557A66',
          dark: '#436251',
          light: '#EBF2EE'
        },
        terracotta: {
          DEFAULT: '#C86D51',
          dark: '#B05A3F',
          light: '#FDF1ED'
        },
        sand: '#E6DFD3'
      },
      fontFamily: {
        serif: ['Fraunces', 'Georgia', 'serif'],
        sans: ['Plus Jakarta Sans', '-apple-system', 'BlinkMacSystemFont', 'sans-serif'],
        mono: ['JetBrains Mono', 'monospace']
      },
      boxShadow: {
        card: '0 2px 12px -2px rgba(44, 42, 41, 0.06), 0 1px 3px -1px rgba(44, 42, 41, 0.04)',
        float: '0 -6px 24px -4px rgba(44, 42, 41, 0.14)'
      }
    }
  }
};
