// Правила игр написаны для Node: там таймер — объект с unref(), в браузере — просто число.
if (typeof setTimeout(() => {}, 0) === 'number')
  Number.prototype.unref = function () {
    'use strict';
    return this;
  };
