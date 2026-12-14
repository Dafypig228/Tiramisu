/**
 * desk/pdf/state.js — the two things the rest of the site needs to know about the PDF Desk
 * without loading it: whether it is open (so the board's global keys and wheel stand aside),
 * and a hook the sync calls when ink or rooms for a paper arrive from another device.
 * The Desk itself (desk.js, pdf.js) is loaded with import() the first time a paper is opened.
 */
export const deskState = {
  open: false,
  /** Set by the Desk while it is loaded: called with the board-store keys a pull just wrote. @type {((keys: string[]) => void)|null} */
  onSynced: null,
};
