/* Address of the FuelFlow backend. After deploying the backend, put its URL here
   (e.g. https://fuelflow-api.onrender.com). Local development uses port 3000. */
window.FUELFLOW_API = ['localhost', '127.0.0.1'].includes(location.hostname)
  ? 'http://localhost:3000'
  : 'https://YOUR-BACKEND.onrender.com';
