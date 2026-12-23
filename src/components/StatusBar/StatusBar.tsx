import { Dynamic, For } from "@solidjs/web";
import { slots } from "../../lib/extensions/slots";

/** 状态栏 = 插槽渲染器：核心与插件的贡献按注册顺序排列。 */
export default function StatusBar() {
  return (
    <footer class="app-statusbar">
      <For each={slots().statusBar}>{(item) => <span data-slot={item.id}><Dynamic component={item.component} /></span>}</For>
    </footer>
  );
}
