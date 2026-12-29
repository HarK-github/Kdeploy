// One-color line icons. They take the color of the text around them.
const PATHS = {
  globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM3 12h18M12 3c5 5 5 13 0 18M12 3c-5 5-5 13 0 18',
  branch: 'M6 8.5v7M18 8.5c0 5-9 2.500-11.500 7.500M6 3.500a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5ZM18 3.500a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5ZM6 15.500a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5Z',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 7v5l3.500 2',
  size: 'M12 3l8 4.500v9L12 21l-8-4.500v-9ZM4 7.500l8 4.500 8-4.500M12 12v9',
  check: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM8 12.500l2.700 2.700L16 9.500',
  cross: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM9 9l6 6M15 9l-6 6',
  layers: 'M12 3l9 5-9 5-9-5ZM3 12.500l9 5 9-5M3 17l9 5 9-5',
  code: 'M8 7l-5 5 5 5M16 7l5 5-5 5M14 4l-4 16',
  brush: 'M4 20c4 1 7-1 6-4a3 3 0 0 0-5 1c-.5 1.500-.3 2.300-1 3ZM10 15L19.500 4.500M12.500 17L20 5',
  image: 'M4 5h16v14H4ZM4 16l5-5 4 4 2.500-2.500L20 17M15.500 8.500h.01',
  letter: 'M5 7V5h14v2M12 5v14M9 19h6',
  file: 'M6 3h8l4 4v14H6ZM14 3v4h4',
};

export default function Icon({ name }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}
