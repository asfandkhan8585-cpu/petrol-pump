/* Address of the FuelFlow API. On Vercel the API lives on the same site (/api/...),
   so no address is needed. Local development runs the API separately on port 3000.
   If the API is hosted elsewhere (e.g. Render), put its full URL in the last line. */
window.FUELFLOW_API = ['localhost', '127.0.0.1'].includes(location.hostname)
  ? 'http://localhost:3000'
  : '';
