import type { UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";

export interface FileDropHandlers {
  onEnter: () => void;
  onLeave: () => void;
  onDrop: (paths: string[]) => void;
}

/** 订阅窗口级 OS 文件拖放：enter/over 显示遮罩，leave 收起，drop 给出真实路径列表（含目录）。 */
export function onFileDrop(handlers: FileDropHandlers): Promise<UnlistenFn> {
  return getCurrentWindow().onDragDropEvent((event) => {
    if (event.payload.type === "enter" || event.payload.type === "over") handlers.onEnter();
    else if (event.payload.type === "leave") handlers.onLeave();
    else if (event.payload.type === "drop") handlers.onDrop(event.payload.paths);
  });
}
