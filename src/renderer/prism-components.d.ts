declare module 'prismjs/components/prism-*' {
  import type * as PrismNS from 'prismjs';
  const register: (prism: typeof PrismNS) => void;
  export default register;
}
