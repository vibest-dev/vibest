const say = (words) => (document.querySelector("#state").textContent = words)
for (let i = 1; i <= 12; i++) {
  const p = document.createElement("p")
  p.textContent = "Answer " + i + ": it depends on what you need."
  document.querySelector("#more").append(p)
}
let net = "?"
const tell = () => say(`script runs, net ${net}, y ${Math.round(scrollY)}, ${matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"}, rtc ${typeof RTCPeerConnection}, ours ${typeof vibest}, focus ${document.hasFocus()} ${document.activeElement?.id || document.activeElement?.localName}`)
tell()
for (const name of ["scroll", "focus", "blur", "focusin", "focusout", "keydown", "mousedown"]) addEventListener(name, () => setTimeout(tell), true)
fetch("https://example.com/", { mode: "no-cors" }).then(() => (net = "OPEN"), () => (net = "shut")).then(tell)
document.querySelector("#try").addEventListener("submit", (event) => {
  event.preventDefault()
  document.querySelector("#said").textContent = "Hello " + document.querySelector("#name").value + ", " + document.querySelector("#mail").value
})
