'use strict';

const fs = require('node:fs');
const path = require('node:path');

class JsonStore {
  constructor(file) {
    this.file = file;
    this.data = {};
    this.load();
  }

  load() {
    try {
      const raw = fs.readFileSync(this.file, 'utf8');
      const parsed = JSON.parse(raw);
      this.data = parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      this.data = {};
    }
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8');
      fs.renameSync(tmp, this.file);
    } catch {
      try {
        fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2), 'utf8');
      } catch {
        // Ignore disk persistence failures; the app keeps running with in-memory state.
      }
    }
  }

  get(key) {
    return this.data[key];
  }

  set(key, value) {
    this.data[key] = value;
    this.save();
    return true;
  }
}

module.exports = { JsonStore };
