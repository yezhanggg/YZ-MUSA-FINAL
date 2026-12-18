// Presentation board (lane D4b): a one-page portfolio sheet made from the design. The shell mounts <BoardPanel />
// (it fills its parent; props: onClose, address of the lot, initial layout).
export { BoardPanel, boardStats, type BoardPanelProps } from './BoardPanel';
export { Board, type BoardProps } from './Board';
export { renderShots, type ShotRequest } from './shots';
export { boardPng, boardCanvas, boardSvgText, copyBoard, printBoard } from './export';
export { LAYOUTS, INKS, PAPERS, SHEET, boardFrame, inkMatrix, type BoardLayout, type BoardOptions, type ShotKind } from './data';
export { default } from './BoardPanel';
