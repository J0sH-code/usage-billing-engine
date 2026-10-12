const app = require('./app');
const { port } = require('./config/env');

app.listen(port, () => {
  console.log(`Usage Billing Engine listening on port ${port}`);
});
