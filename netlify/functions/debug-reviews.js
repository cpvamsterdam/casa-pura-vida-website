// Switched off. This file only replaces the old one; it can be deleted from the repository.
const { reply } = require('./utils/http');

exports.handler = async () => reply(410, { error: 'Gone.' });
