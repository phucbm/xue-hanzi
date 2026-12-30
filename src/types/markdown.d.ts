// Markdown is imported as text (the turbopack rule in next.config.ts).
declare module "*.md" {
  const text: string;
  export default text;
}
