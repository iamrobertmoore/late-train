# What outside testing found

On 27 Dec 2026 I posted the site in a local WhatsApp group and asked for testing. I don't know who tested it or how many they were, and the feedback reached me as one list each time. The record shows 12 deposits that morning, [18](https://late-train-uk.vercel.app/#/pay/18) to [29](https://late-train-uk.vercel.app/#/pay/29), from 12 new accounts inside eleven minutes, several of them 25 seconds apart and all, as far as my logs show, from one connection. So read it as one methodical round of testing, not as twelve people. It was test money and the practice venue, and it was done because I asked, so this says how usable the site was that day. It doesn't show that anyone would pay a real deposit this way.

The first list gave it 7 out of 10 overall, with 9 for the idea and 5 for getting started the first time. I fixed what it named and asked again that afternoon. The second list gave it 8.5.

## What broke in the morning, and what I changed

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

## The afternoon

The second round left five more deposits, one after another, [31](https://late-train-uk.vercel.app/#/pay/31) to [35](https://late-train-uk.vercel.app/#/pay/35). Four trains were in time and the practice venue was paid. The fifth, the 14:23 into Gatwick Airport, got in four minutes late on a three minute limit, and [the deposit went back](https://late-train-uk.vercel.app/#/pay/32) with nobody asking for it. Every account got its test money. This is what was left, and what I changed:

| What they hit | What changed |
|---|---|
| A mistake in the form was explained twice, under the box and again in the summary | It's explained once, under the box. The summary says which box to look at |
| Making an account took long enough to need a progress bar | It has one now, with a block for each of the three steps. It usually takes about 15 seconds |
| The receipt used the oracle's own terms | It says in two sentences how the arrival was checked. The full table is folded under that |
| They hadn't been able to test the two-tab problem again | So I did, and my morning fix had missed a case: if the second tab forgot the account before making a new one, the first still switched without a word. Now it says so there too, and won't pay until you accept it |

Timing the setup for the progress bar turned up a bug of my own. Testnet takes one transaction from an account at a time, and all the test money came from one account. When several people signed up in the same few seconds they got in each other's way, and in my test one of them waited 45 seconds. Each top-up now travels on its own account. I sent six at once and all six arrived within five seconds.

`web/e2e/testers.mjs` checks most of both lists in a browser, so they don't come back.

## What they liked

The departure board, the summary that updates as you type, the practice booking, being told when the balance is too low, a deal page you can send to someone, and the explanation of how each train was settled.

The feedback asked for it to feel like booking a restaurant with a train-delay guarantee. That's the direction I took the deposit page in.
