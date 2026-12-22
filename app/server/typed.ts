// What a coach program of the app's own (printer.ts, opencode.ts) prints in its terminal, and what he and the app type there,
// read as Claude Code's prompt reads it: text then Enter, a paste with a clear end, an image's path pasted, Backspace, Esc or
// Ctrl+C to stop.

/** `text` broken between words at `width`: a terminal would cut the word at its edge. A code block keeps its lines, to be copied. */
export const wrapped = (text: string, width: number): string => text.split(/(^ *```[^]*?^ *```)/m)
  .map((part, i) => (i % 2 ? part : part.replace(new RegExp(`(?!.{1,${width}}$)(.{1,${width}}) `, 'gm'), '$1\n'))).join('');
/** `ink`: grey or red, put on after the lines are broken: a colour code takes no room. */
export const say = (text: string, ink = (s: string) => s) => void process.stdout.write(`${ink(wrapped(text, process.stdout.columns || 100)).replace(/\r?\n/g, '\r\n')}\r\n`);
export const prompt = () => void process.stdout.write('\r\n\x1b[1m>\x1b[22m ');
/** --text-3 and --wa of tokens.css: a terminal's own dim and red are too dark on this ground. */
export const grey = (s: string) => `\x1b[38;2;150;148;143m${s}\x1b[39m`;
export const red = (s: string) => `\x1b[38;2;255;116;85m${s}\x1b[39m`;

/** Starts reading. `submit` gets each message, `isImage` says which pasted paths are pictures. Returns whether something stands unsent. */
export function onTyped(submit: (text: string, files: string[]) => void, stop: () => void, isImage: (file: string) => boolean = () => false): () => boolean {
  let text = '';
  let files: string[] = [];
  let input = '';
  process.stdin.setRawMode?.(true);
  process.stdin.on('data', (d) => {
    input += d.toString();
    while (input) {
      const pasted = /^\x1b\[200~([\s\S]*?)\x1b\[201~/.exec(input);
      if (!pasted && input.startsWith('\x1b[200~')) return; // its end is still to come
      const key = pasted ? null : /^\x1b[[O][0-9;?]*[ -/]*[@-~]/.exec(input); // an arrow and the like: there is nothing to move in
      const ch = pasted?.[0] ?? key?.[0] ?? String.fromCodePoint(input.codePointAt(0)!);
      input = input.slice(ch.length);
      if (key) continue;
      if (pasted && isImage(pasted[1])) {
        files.push(pasted[1]);
        process.stdout.write(`[Image #${files.length}] `);
      } else if (ch === '\r') {
        process.stdout.write('\r\n');
        const sent = { text: text.trim(), files };
        text = '';
        files = [];
        if (sent.text || sent.files.length) submit(sent.text, sent.files);
      } else if (ch === '\x1b' || ch === '\x03') stop();
      else if (ch === '\x7f') {
        if (text) process.stdout.write('\b \b');
        text = [...text].slice(0, -1).join('');
      } else if (pasted || ch >= ' ' || ch === '\n' || ch === '\t') {
        text += pasted ? pasted[1] : ch;
        process.stdout.write((pasted ? pasted[1] : ch).replace(/\r?\n/g, '\r\n'));
      }
    }
  });
  process.stdout.write('\x1b[?2004h'); // pastes come with a clear end
  return () => !!text;
}
