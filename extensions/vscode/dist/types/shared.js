"use strict";
// Local types for VS Code extension (copied from shared package)
Object.defineProperty(exports, "__esModule", { value: true });
exports.WebSocketEvent = void 0;
// WebSocket Events
var WebSocketEvent;
(function (WebSocketEvent) {
    WebSocketEvent["VALIDATION_STARTED"] = "validation.started";
    WebSocketEvent["VALIDATION_PROGRESS"] = "validation.progress";
    WebSocketEvent["VALIDATION_RESULT"] = "validation.result";
    WebSocketEvent["VALIDATION_FAILED"] = "validation.failed";
})(WebSocketEvent || (exports.WebSocketEvent = WebSocketEvent = {}));
//# sourceMappingURL=shared.js.map