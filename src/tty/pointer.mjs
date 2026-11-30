// Ghostty Web 0.4 tracks DEC mouse modes but does not emit pointer reports.
export function forwardPongPointer(element, terminal, send) {
    const canvas = element.querySelector("canvas");
    let lastColumn = -1;
    let lastRow = -1;

    function move(event) {
        const bounds = canvas.getBoundingClientRect();
        if (!bounds.width || !bounds.height) return;

        const column = Math.floor((event.clientX - bounds.left) * terminal.cols / bounds.width);
        const row = Math.floor((event.clientY - bounds.top) * terminal.rows / bounds.height);
        if (column < 0 || column >= terminal.cols || row < 0 || row >= terminal.rows) return;
        if (column === lastColumn && row === lastRow) return;

        lastColumn = column;
        lastRow = row;
        send(`\x1b[<35;${column + 1};${row + 1}M`);
    }

    canvas.addEventListener("pointermove", move);
    return () => canvas.removeEventListener("pointermove", move);
}
