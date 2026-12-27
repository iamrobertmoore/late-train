# What the first testers did

On 27 Dec 2026 I posted the site in a local WhatsApp group and people tried it that morning. They made 12 deposits on testnet, [18](https://late-train-uk.vercel.app/#/pay/18) to [29](https://late-train-uk.vercel.app/#/pay/29), with test money and the practice venue. They were testing it because I asked, so this says how usable it was that day. It doesn't show that anyone would pay a real deposit this way.

They scored it 7 out of 10 overall. The highest mark was 9 for the idea and the lowest was 5 for getting started the first time.

## What broke, and what I changed the same day

| What they hit | Why | What changed |
|---|---|---|
| A deposit of $0.001 showed as $0.00 on the button and the receipt | Amounts were rounded for display | Deposits are whole cents, from $0.01. Anything else is refused in words before you can pay |
| One new account never got its test dollars | Most likely my own limit on top-ups per connection. The page gave a different reason | A higher limit that says when it lifts, and the page tries again by itself with a countdown |
| Two 11:35 trains to Clapham Junction had the same summary | The summary left out where a train starts | The summary and the deal page name both ends of the journey |
| A second tab, still open from before, had switched to another test account | Both tabs shared one saved account | The older tab says the account has changed and won't pay until you accept it |
| Words like trustline, friendbot and XLM on the way to a deposit | I wrote them for developers | Plain words on that path. The contract details are still there, one click away |
| The practice booking was easy to miss, and the Stellar address box was off-putting | The address came first | The practice venue is the default. The address box appears only if someone else holds your booking |
| A train they had picked closed, and the page didn't say so | It dropped the choice silently | It names the train and when it closed |
| Some explorer links said the transaction wasn't found | The explorer was running behind. The four I checked later all opened | Each deal also links to the raw transaction, which is there straight away |
| It wasn't clear who decides how late is too late | The form didn't say | It does now: you set it, or the venue's link sets it for you |

`web/e2e/testers.mjs` checks most of these in a browser, so they don't come back.

## What they liked

The departure board, the summary that updates as you type, the practice booking, being told when the balance is too low, a deal page you can send to someone, and the explanation of how each train was settled.

The feedback asked for it to feel like booking a restaurant with a train-delay guarantee. That's the direction I took the deposit page in.
