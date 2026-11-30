/**
 * Shared by the server route that serves `/api/plugins/:name/renderer.mjs` and the dev gallery,
 * so both render plugin view trees through the same host code.
 */
// Host-owned ES module. Guest output is data and cannot set attributes that load resources,
// inject markup, style the app globally, or execute a browser callback.
export const PLUGIN_RENDERER_MODULE = `
export function createRenderer(React) {
  return function PluginRenderer({ tree, onAction }) {
    const form = React.useRef(null);
    const fields = () => Object.fromEntries(new FormData(form.current));
    function render(node, key, timelineItem = false) {
      if (node === null || typeof node !== "object") return node;
      const { type, props, children } = node;
      const attrs = { key };
      if (props.layout === "timeline") attrs.className = "flex gap-4 overflow-x-auto py-3";
      if (timelineItem && type === "li") {
        attrs.className = "rounded-lg border p-3";
        attrs.style = { flex: "0 0 13rem" };
      }
      if (props.layout === "row") attrs.className = "flex flex-wrap items-center gap-2";
      if (type === "time") attrs.dateTime = props.dateTime;
      if (type === "input") Object.assign(attrs, { name: props.name, defaultValue: props.value, className: "rounded border px-2 py-1" });
      if (type === "button") Object.assign(attrs, {
        type: "button", className: "rounded border px-2 py-1",
        onClick: props.action ? () => onAction(props.action, fields()) : undefined,
      });
      if (props.dragIndex !== undefined) Object.assign(attrs, {
        draggable: true, onDragStart: (event) => event.dataTransfer.setData("text/plain", String(props.dragIndex)),
      });
      if (props.dropAction) Object.assign(attrs, {
        onDragOver: (event) => event.preventDefault(),
        onDrop: (event) => {
          event.preventDefault();
          onAction(props.dropAction, { ...fields(), from: event.dataTransfer.getData("text/plain") });
        },
      });
      return type === "input" ? React.createElement(type, attrs) : React.createElement(type, attrs, props.text, ...children.map((child, index) => render(child, index, props.layout === "timeline")));
    }
    return React.createElement("form", { ref: form, className: "space-y-3", onSubmit: (event) => event.preventDefault() }, render(tree, 0));
  };
}
`;
