# Fernway shop

The web shop of Fernway, a plant nursery. It is plain Node: no build step and no packages.

- `src/server.js` answers the pages and the API.
- `src/catalog.js` holds the plants, `src/stock.js` asks the warehouse what is left.
- `src/cart.js` and `src/checkout.js` turn a cart into an order.
- `src/payment.js` talks to the payment provider.

Start it with `npm start`, test it with `npm test`.
