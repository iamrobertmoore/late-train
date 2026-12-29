# Transactions on Stellar testnet

The ones behind the README, and more. `node scripts/verify-evidence.mjs` looks up every one of them on Horizon. The contract ids are in the [README](../README.md#contracts-on-testnet).

## Real trains

| What | Transaction |
|---|---|
| A late train: a passkey account locks 0.10 USDC on the 06:59 to East Croydon from Gatwick Airport, within 5 min | [`2696f43f...008b`](https://stellar.expert/explorer/testnet/tx/2696f43f57a763b7316c77df2662dc052d1b728c92cf8e7807b9e55abb17008b) |
| Reporter B (TRUST): 6 min late | [`2abb239e...f701`](https://stellar.expert/explorer/testnet/tx/2abb239e04d363d0c7f1eee79fa51b9f90443a999adcbd099b8df6c9e67ff701) |
| Reporter A (Darwin): 6 min 49 s late; oracle decided at 07:06:30 | [`c83c1ab4...40ad`](https://stellar.expert/explorer/testnet/tx/c83c1ab4ab4825f50c5b208dd70fddc7a0aa796c70bb8e97bff6f2e38a3740ad) |
| Keeper released it at 07:06:40: the payer is refunded | [`b0821f27...857f`](https://stellar.expert/explorer/testnet/tx/b0821f27b91264f9af3d6581bfbb886486fcc39457377306252fd57ca1b4857f) |
| A venue's link, asking for East Croydon by 12:45: 0.20 USDC locked at 08:59 on 26 Dec on the 12:29 from Brighton, limit ten minutes | [`1ec9a2d3...affa`](https://stellar.expert/explorer/testnet/tx/1ec9a2d3f676c0a1bfe6d53103508ccfdcfd3efeb72fe6f9c101fd588aa4affa) |
| Network Rail's system says 12:41:00, National Rail's 12:41:26: the oracle decides, twelve minutes late | [`f26f36c2...a587`](https://stellar.expert/explorer/testnet/tx/f26f36c2206b047205d9575160ece207171d233e3fb04c9cd7dbb12696fca587) |
| Keeper released it at 12:42:05: the payer is refunded | [`e4074a9a...fb68`](https://stellar.expert/explorer/testnet/tx/e4074a9a0b11b9a10f492ba492404344992de558d8a81a8644cee36460a2fb68) |
| A deposit left nearly six hours ahead: 0.20 USDC on the 13:07 to Gatwick Airport, locked at 07:08 | [`5b7caa0f...4472`](https://stellar.expert/explorer/testnet/tx/5b7caa0f1fba661efc5606c3a91615a3ed1cca8f5b9e29537f94f27fa5364472) |
| Network Rail's system says 13:13:00 | [`b3e5d30a...8b3a`](https://stellar.expert/explorer/testnet/tx/b3e5d30ac00dc059602b0c044d5d0ec0046afbddfac989e7a163493df10d8b3a) |
| National Rail's says 13:14:01, 61 seconds apart with a limit of 60: the oracle refuses to decide | [`2823299f...1f3a`](https://stellar.expert/explorer/testnet/tx/2823299fa6f32f2d02504efccce3c2d501f1e41aece31ab9817c7a5d657e1f3a) |
| No answer by 19:07, six hours after the train was due: the keeper released it at 19:07:35 and the payer is refunded | [`2fdf637e...d7ee`](https://stellar.expert/explorer/testnet/tx/2fdf637e62a152a95471418b7efdd900c4a0e8eed303381e23bb3609c9c0d7ee) |
| A deposit from a request link: a passkey account locks 0.20 USDC on the 00:03 to Stratford from Shenfield, within 10 min | [`d9148f2f...b98a`](https://stellar.expert/explorer/testnet/tx/d9148f2f3402794c833ac5050413445953e39c49f1177d576dce8a4151b3b98a) |
| Reporter A (Darwin): arrived 00:02:25, 35 s early | [`f5363ab7...8078`](https://stellar.expert/explorer/testnet/tx/f5363ab75f6e53095923f1380490a4dbd0f798b4f448c61f1a12fdc9a6188078) |
| Reporter B (TRUST): 60 s early; oracle decided at 00:03:44 | [`7985b127...fe74`](https://stellar.expert/explorer/testnet/tx/7985b127564955bf6f6f3316b8e3f6e2f78bcf2fad8e5c62cef6fe620eb6fe74) |
| Keeper released it at 00:03:54, 89 s after arrival: the recipient is paid | [`0980f277...99f1`](https://stellar.expert/explorer/testnet/tx/0980f27771f353cda382e602be386a583c59de4625fa00a3fe8e31c6590a99f1) |
| Pay on arrival, two rail systems: a passkey account locks 0.20 USDC on the 21:01 to Gatwick Airport from Brighton, within 10 min | [`f2b0d1bb...65dc`](https://stellar.expert/explorer/testnet/tx/f2b0d1bbcc6bd7c73862756d4cbeb7aa1753e4c4ad3a1d1bace6ae7324e065dc) |
| Reporter B (TRUST): 60 s early | [`0f903a75...79ca`](https://stellar.expert/explorer/testnet/tx/0f903a757c74f83729e13d29e5fa5b9b7e5d25c957ff98230ed3fb89a6d579ca) |
| Reporter A (Darwin): arrived 21:00:55, 5 s early; oracle decided | [`feeb456a...e6de`](https://stellar.expert/explorer/testnet/tx/feeb456ab26a6c30750699ce7d86efaf9783f5be400f609fa57a63db7867e6de) |
| Released by anyone's button press, 102 s after arrival: the recipient is paid | [`6d017fdb...3e8d`](https://stellar.expert/explorer/testnet/tx/6d017fdb142a0d2c1bcdea48cf8ca4e5d8e3b27c53bdc4dbb6b0d63f52323e8d) |
| Clapham Junction from Gatwick Airport, 26 Dec, due 07:42: a passkey account backs it late with 0.10 USDC at 07:14 | [`545fdc3a...69b0`](https://stellar.expert/explorer/testnet/tx/545fdc3ae32f8e51db4c95c2d15e5a15618e92470fc010584b6941934a4369b0) |
| 10 min late by both systems: the stake is paid 0.44 in the settlement | [`d8de8a25...1e73`](https://stellar.expert/explorer/testnet/tx/d8de8a25a6545b74610fdb6322df0de2160bd13c24fadb40d9d9bdd5aeaa1e73) |
| Reading from London Paddington, 24 Dec, due 13:16: 8 min late by both systems; a 0.10 USDC stake paid 0.67 | [`2d2de527...339d`](https://stellar.expert/explorer/testnet/tx/2d2de527bfe168cae7d751b494668d204cf0c2d015de87fb014a31e2a8ea339d) |
| Pay on arrival: a passkey account locks 0.20 USDC on the 17:41 to Watford Junction, within 10 min | [`fea13e9a...c919`](https://stellar.expert/explorer/testnet/tx/fea13e9a517e9d810ea25da99859488a460c62a7559029fa3c4db4d9e72dc919) |
| It arrived 49 s late: the recipient is paid | [`c3bb3eeb...1ed9`](https://stellar.expert/explorer/testnet/tx/c3bb3eeb6b197242c8ee2edc2a294d5736e5c9040f3ed1e875e6a8c3da031ed9) |
| Pay on arrival on the 17:20 to Clapham Junction, within 10 min | [`520c44ed...c210`](https://stellar.expert/explorer/testnet/tx/520c44ed07b64d95d6ede3cae1c28ef7a97342dba9ac81a3e66e02100ec8c210) |
| It arrived 12 min 44 s late: the payer is refunded | [`d20a971e...d655`](https://stellar.expert/explorer/testnet/tx/d20a971e8e728e3154b6194f3b7ae9b76b49dc9dc93e33777cc4fa034a35d655) |
| Pay on arrival: 0.1 USDC locked on the 17:54 Manchester Piccadilly from Holyhead, within 10 min | [`2d181571...4a57`](https://stellar.expert/explorer/testnet/tx/2d1815715dff4cd574729abbd91837b6c2123ecf87c320c1d1201f1298974a57) |
| Arrived 18:02:22, 8 min 22 s late by both sources; oracle decided at 18:02:47 | [`738ec152...7d42`](https://stellar.expert/explorer/testnet/tx/738ec15253689b40f083e0757417fff35baa7740960618736fdd37e7595c7d42) |
| Keeper released the deal at 18:02:57, 35 s after arrival: recipient paid | [`ec78670d...6a94`](https://stellar.expert/explorer/testnet/tx/ec78670d940fff1d9212ec90a6e6e154a3c14b1c5d74892ec48a6a7da0176a94) |
| Real train, 16:10 Wolverhampton from Birmingham New Street: listed | [`002f1ef9...a861`](https://stellar.expert/explorer/testnet/tx/002f1ef9747539524299007d73ae14848456f4dc0b8d1b057cee8bfaa19da861) |
| Reporter A (Rail Data Marketplace): arrived 16:18:55, 535 s late | [`15ddb7d9...a6e5`](https://stellar.expert/explorer/testnet/tx/15ddb7d9819835f7b8b668a33928f3ba8f285791b6da3a235e52f116cfaea6e5) |
| Reporter B (public relay): the same 535 s; oracle decided | [`46e097f4...72dc`](https://stellar.expert/explorer/testnet/tx/46e097f4fcef3486f5e9a3462950d9c09454de859af6fb8ad0800bc5267172dc) |
| Settled late | [`51cfdebc...b185`](https://stellar.expert/explorer/testnet/tx/51cfdebcefc8fe351df0d40cd8f0fc4f3708c9721174c2c3471c03af43a0b185) |
| Decided by two separate systems, 22 Dec: Darwin and Network Rail's TRUST both put the 11:10 at Wolverhampton 300 s late | [`87294863...4cec`](https://stellar.expert/explorer/testnet/tx/872948631ab8530f327959c8a2c5e2b85b6c1320db3a66ed7ef553f2ea2d4cec) |
| Real train, 16:15 Preston from Glasgow Central: 0.1 USDC backed on time | [`2175ca02...e861`](https://stellar.expert/explorer/testnet/tx/2175ca0259ad462d3f7e44347547031bb8f02b77120dcd28ab1e3c10cea4e861) |
| Arrived 92 s early by both sources; settled on time and paid 0.19 USDC in the same call | [`7e8114ad...b899`](https://stellar.expert/explorer/testnet/tx/7e8114adce7bac02f509f60572b66b0b570084e0f00fa37e7042c73f5656b899) |
| Passkey account backs a real train (0.20 USDC, fee paid by the sponsor) | [`64219171...0700`](https://stellar.expert/explorer/testnet/tx/64219171a64ca953f761ebb8b04dd563614c94eaa8f474603814b43d98880700) |

## The contracts

| What | Transaction |
|---|---|
| Real train, the 19:32 into Watford Junction, 22 Dec: reads 68 seconds apart, refused | [`91efb01e...dcff`](https://stellar.expert/explorer/testnet/tx/91efb01ee5b75d030d700d056ea7c2671fdd635db267af24f64f533450b4dcff) |
| Oracle test, 21 Dec: reads disagree, refused | [`45463254...a4fd`](https://stellar.expert/explorer/testnet/tx/454632547e976027ed6b4c8ae0812035dd04536e35bb6300e5f99a7bbaada4fd) |
| Oracle test, 21 Dec: reads agree, decided | [`bb18a1d1...fe5d`](https://stellar.expert/explorer/testnet/tx/bb18a1d115b3fc3be0f934618158854d9b105c2504ad82ee51359869b0bcfe5d) |
| Oracle test, 21 Dec: a stale read sent on purpose, refused | [`8e6db15d...aa1e`](https://stellar.expert/explorer/testnet/tx/8e6db15da6fa483f6033e0b5f60cfe5a40efe1f05455c085457772448fd5aa1e) |
| Oracle test, 21 Dec: a read from the future sent on purpose, refused | [`7a627605...98b3`](https://stellar.expert/explorer/testnet/tx/7a6276058121641bd2b703df46d0f2d0a64db2cd0f08040c0914fc69d34e98b3) |
| Pool: LP deposits 10 USDC | [`6d0e44a1...e95b`](https://stellar.expert/explorer/testnet/tx/6d0e44a106135adcb5a7ea43c0e20e37c44118d15adae922e70e1c114870e95b) |
| v2 pool seeded with 10 USDC | [`7026afd4...165b`](https://stellar.expert/explorer/testnet/tx/7026afd4e81878eec6600308a86180f0395cf0bf1a052534bd99d3d85b49165b) |
| Route seeded from ORR punctuality (East Midlands Railway, 21.9% 5+ min late): lists at $0.238 late | [`8164be3d...9029`](https://stellar.expert/explorer/testnet/tx/8164be3d7f8932c544b826bb5651c729273d075123689bfaca7bfae8530f9029) |
| Market v2 upgraded in place (`upgrade`): one market may risk at most half the pool, and a deposit into a pool worth nothing is refused | [`53105bc9...2e5f`](https://stellar.expert/explorer/testnet/tx/53105bc952d59c04f41ba34240c766bf44297ad32f27d78e8903ed807f122e5f) |
| Market v2 upgraded in place again, 24 Dec: `close`, `claim`, deposits priced on reserved value | [`60b5f875...4dee`](https://stellar.expert/explorer/testnet/tx/60b5f87585cd0f52e51650ac6ab96514a0a74d23665a1f43d1ae618fd3364dee) |
| x402: an agent pays 0.01 USDC for one oracle read | [`f6963461...9909`](https://stellar.expert/explorer/testnet/tx/f696346135d63542453e559c4c13e734b2017573383196d8de84a6622f209909) |

## Stellar Registry

| What | Transaction |
|---|---|
| Stellar Registry: oracle Wasm published as `unverified/late-train-event-oracle` 0.1.0 (hash 11522c48, the deployed one) | [`92d1964f...cab3`](https://stellar.expert/explorer/testnet/tx/92d1964f72b9d5585c7a42ac299efb416a099d7ec3a7e824449e4f99c475cab3) |
| Stellar Registry: the deployed oracle registered under that name | [`f2ebd175...f46e`](https://stellar.expert/explorer/testnet/tx/f2ebd1753df406785a2ee0792014cd00aa9f76f398dee4e919f87ad64401f46e) |
| Stellar Registry: arrival escrow v1 Wasm published as 0.1.0 (hash fca7d18a) | [`f34b5dc1...29b6`](https://stellar.expert/explorer/testnet/tx/f34b5dc1dbf1f25744bcf2663c2a5ad75f4a34ed8829384bae74363b438829b6) |
| Stellar Registry: arrival escrow 0.2.0 published (hash 3c3b297e, the deployed one) | [`83bca615...d1dd`](https://stellar.expert/explorer/testnet/tx/83bca615493d924120961cc68e6db366ce2f6dada5a9f5980c26c154e093d1dd) |
| Stellar Registry: the name moved to the new escrow | [`77d03512...f268`](https://stellar.expert/explorer/testnet/tx/77d0351212e75ae1c009a14db4dcc99a90976e00031630c1405a6e930193f268) |
| Stellar Registry: arrival escrow v1 registered by name | [`fbf94aa2...9406`](https://stellar.expert/explorer/testnet/tx/fbf94aa250f628d16b4ca4d5a8d9f9cd9a6aaece3e92a1c5f924359f8e4f9406) |

## Check market, before any real train

These used made-up reads to test the contracts.

| What | Transaction |
|---|---|
| Check market listed (not a real train) | [`3558d919...8429`](https://stellar.expert/explorer/testnet/tx/3558d919dc1bbd2fcd57bff6b9e602be6ae1b579e5b9c6138648543a3c2d8429) |
| Backed late: 1 USDC at 0.525, pays 1.9047619 | [`bf8dde37...2d96`](https://stellar.expert/explorer/testnet/tx/bf8dde375264991d11d5b74dbacff2f1efb8abc7cf5eb5feebe44f9001592d96) |
| Reporters agree (372 s and 365 s late) | [`7e85e161...4533`](https://stellar.expert/explorer/testnet/tx/7e85e161791243dd2ad8337a1335547f45c8782b1a708bc6f16991436eb94533) |
| Settled late, winner paid in the same call | [`16543492...740a`](https://stellar.expert/explorer/testnet/tx/16543492dda68e014f72b2a21ec3939e0180028b3488cb99a8e6e3c775dd740a) |
| Escrow: 0.1 USDC locked on a check event | [`69b82e6d...6beb0`](https://stellar.expert/explorer/testnet/tx/69b82e6d1314748215e9d265e724712610e2528ec373bd09ca4f28200cf6beb0) |
| Escrow: released to the recipient (240 s and 250 s, within 600 s) | [`3a778c07...99e2`](https://stellar.expert/explorer/testnet/tx/3a778c0789aee4cf7c7e99bdfc2da31b23d85bf639515c1898f1b4a0544099e2) |
