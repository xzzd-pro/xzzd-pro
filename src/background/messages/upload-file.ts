import type { PlasmoMessaging } from "@plasmohq/messaging"

import { isAllowedMessageSender } from "../sender"
import {
  uploadHomeworkFile,
  type UploadFileRequest,
  type UploadResponse
} from "../upload"

/**
 * Uploads a homework file on behalf of a content script.
 * Request body: file name, size and content (base64 by default).
 * Responds with the upload id on success, or `{ success: false, error }`.
 */
const handler: PlasmoMessaging.MessageHandler = async (req, res) => {
  if (!isAllowedMessageSender(req)) {
    res.send({
      success: false,
      error: "Unauthorized message sender"
    } satisfies UploadResponse)
    return
  }

  const body = (req.body || {}) as Partial<UploadFileRequest>

  // An empty file encodes to "", which is still a valid payload.
  if (
    !body.fileName ||
    typeof body.fileSize !== "number" ||
    (typeof body.fileData !== "string" && !body.fileData)
  ) {
    res.send({
      success: false,
      error: "Invalid upload payload"
    } satisfies UploadResponse)
    return
  }

  const response = await uploadHomeworkFile({
    type: "UPLOAD_FILE",
    fileName: body.fileName,
    fileSize: body.fileSize,
    fileData: body.fileData,
    encoding: body.encoding
  })

  res.send(response)
}

export default handler
