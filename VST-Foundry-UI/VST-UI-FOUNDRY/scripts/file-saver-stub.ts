// Node stub for file-saver: the headless export never calls saveAs.
export function saveAs(): void {
  throw new Error("saveAs is browser-only; not used in headless export");
}
export default { saveAs };
