export class MessageToolsError extends Error {
  constructor(code, message) {
    super(message)
    this.code = `message-tools/${code}`
  }
}
