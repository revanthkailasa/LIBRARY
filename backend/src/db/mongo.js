'use strict';

const mongoose = require('mongoose');
const { env } = require('../config/env');
const { logInfo, logError } = require('../utils/logger');

let listenersAttached = false;

async function connectMongo(uri = env.mongodbUri) {
  if (!uri) {
    return { connected: false, reason: 'MONGODB_URI not set' };
  }

  if (mongoose.connection.readyState === 1) {
    return { connected: true };
  }

  if (!listenersAttached) {
    mongoose.connection.on('connected', () => {
      logInfo('MongoDB connected');
    });
    mongoose.connection.on('disconnected', () => {
      logInfo('MongoDB disconnected');
    });
    mongoose.connection.on('error', (err) => {
      logError(err);
    });
    listenersAttached = true;
  }

  try {
    await mongoose.connect(uri, {
      serverSelectionTimeoutMS: 4000,
    });
    return { connected: true };
  } catch (err) {
    await logError(err);
    return { connected: false, reason: err.message };
  }
}

function isMongoConnected() {
  return mongoose.connection.readyState === 1;
}

function getMongoStatus() {
  const states = {
    0: 'disconnected',
    1: 'connected',
    2: 'connecting',
    3: 'disconnecting',
  };
  return states[mongoose.connection.readyState] || 'unknown';
}

async function disconnectMongo() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}

module.exports = { connectMongo, isMongoConnected, getMongoStatus, disconnectMongo };
