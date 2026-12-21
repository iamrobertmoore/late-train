import { greet } from "./greet";

const form = document.querySelector<HTMLFormElement>("#f")!;
const input = document.querySelector<HTMLInputElement>("#to")!;
const out = document.querySelector<HTMLPreElement>("#out")!;

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  out.textContent = "Calling testnet...";
  try {
    out.textContent = await greet(input.value);
  } catch (err) {
    out.textContent = `Failed: ${String(err)}`;
  }
});
