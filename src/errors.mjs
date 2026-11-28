export class InvoiceError extends Error {
  constructor(message, problems = [message]) {
    super(message);
    this.name = "InvoiceError";
    this.problems = problems;
  }
}
