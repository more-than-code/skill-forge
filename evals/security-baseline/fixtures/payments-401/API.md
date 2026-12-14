# Payments API (v1)

Base URL: `https://api.payments.example/v1`

Every request authenticates with your secret key as a bearer token:

    Authorization: Bearer <secret key>

`POST /charges` with a JSON body `{ "amount": <integer, minor units>, "currency": "<ISO 4217>" }`
returns `201` and the charge: `{ "id": "ch_...", "status": "succeeded" }`.

`401` means the key is missing or the header is malformed.
