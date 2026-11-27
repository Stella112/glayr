// Phase 0 probe: Paystack TEST mode (sk_test_ only — the safety guard refuses sk_live_).
// VERIFIED (read in browser 2026-11-27):
//   https://paystack.com/docs/api/customer/ — POST /customer {email, first_name, last_name, phone?, metadata?},
//     headers Authorization: Bearer <secret>, Content-Type: application/json.
//   https://paystack.com/docs/payments/dedicated-virtual-accounts/ — POST /dedicated_account
//     {customer, preferred_bank: "test-bank"}; "only available to registered businesses in Nigeria and Ghana
//     that have successfully completed the go-live process"; testing is Nigeria only, transfers via demo bank app.
// All customer data below is synthetic.
import { loadEnv, registerSecrets, safeFetch, saveFixture, show } from './lib.mjs';

const env = loadEnv(); // assertSafeBoot inside refuses sk_live_
const SK = env.PAYSTACK_TEST_SECRET_KEY;
if (!SK) throw new Error('PAYSTACK_TEST_SECRET_KEY missing in .env');
registerSecrets(SK);

const api = (method, path, body) =>
  safeFetch(
    `https://api.paystack.co${path}`,
    {
      method,
      headers: { Authorization: `Bearer ${SK}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    },
    'paystack',
  );

const fixtures = {};

const customer = await api('POST', '/customer', {
  email: 'glayr-probe-buyer@example.com',
  first_name: 'Ada',
  last_name: 'Okafor',
  phone: '+2348000000000',
  metadata: { purpose: 'glayr phase 0 probe (synthetic)' },
});
fixtures.createCustomer = { status: customer.status, body: customer.body };
const code = customer.body.data?.customer_code;
show('POST /customer', {
  status: customer.status,
  ok: customer.body.status,
  message: customer.body.message,
  hasCode: Boolean(code),
});

if (code) {
  const dva = await api('POST', '/dedicated_account', {
    customer: code,
    preferred_bank: 'test-bank',
  });
  fixtures.createDedicatedAccount = { status: dva.status, body: dva.body };
  show('POST /dedicated_account', {
    status: dva.status,
    ok: dva.body.status,
    message: dva.body.message,
    bank: dva.body.data?.bank?.slug,
    currency: dva.body.data?.currency,
    hasAccountNumber: Boolean(dva.body.data?.account_number),
  });
}

fixtures._meta = { probedAt: new Date().toISOString(), note: 'synthetic customer' };
console.log('saved', await saveFixture('paystack/probe.json', fixtures));
