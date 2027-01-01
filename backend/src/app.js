'use strict';

const path = require('node:path');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const routes = require('./routes');
const notFoundHandler = require('./middleware/notFound');
const errorHandler = require('./middleware/errorHandler');

function createApp() {
  const app = express();
  const publicDir = path.resolve(__dirname, '../../frontend');

  app.use(helmet());
  app.use(cors());
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));

  app.use(express.static(publicDir, { index: false }));

  app.get('/', (req, res, next) => {
    const accept = (req.headers.accept || '').toLowerCase();
    if (accept.includes('text/html')) {
      return res.sendFile(path.join(publicDir, 'index.html'));
    }
    return next();
  });

  app.use('/ui', express.static(publicDir));
  app.use('/api', routes);
  app.use('/', routes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

module.exports = { createApp };
