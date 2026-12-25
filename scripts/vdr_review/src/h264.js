/*
 * VDRH264 - frame-coded, 8-bit H.264 FRExt High 4:4:4 (profile 144),
 * CABAC I and P pictures with flat scaling and type 0 picture order.
 * Written from JVT-G050r1 (2003) and JVT-L047d12 (July 2004).
 * No code from any existing implementation is used.
 */
(function (root, build) {
  'use strict';
  const api = build();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else root.VDRH264 = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
'use strict';

// BEGIN SPEC TABLES
// 9.3.1.1: interleaved (m,n) pairs. Undefined slots are zero.
const initI = new Int8Array([
  20,-15,2,54,3,74,20,-15,2,54,3,74,-28,127,-23,104,-6,53,-1,54,
  7,51,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,
  0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,
  0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,
  0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,
  0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,
  0,41,0,63,0,63,0,63,-9,83,4,86,0,97,-7,72,13,41,3,62,
  0,11,1,55,0,69,-17,127,-13,102,0,82,-7,74,-21,107,-27,127,-31,127,
  -24,127,-18,95,-27,127,-21,114,-30,127,-17,123,-12,115,-16,122,-11,115,-12,63,
  -2,68,-15,84,-13,104,-3,70,-8,93,-10,90,-30,127,-1,74,-6,97,-7,91,
  -20,127,-4,56,-5,82,-7,76,-22,125,-7,93,-11,87,-3,77,-5,71,-4,63,
  -4,68,-12,84,-7,62,-7,65,8,61,5,56,-2,66,1,64,0,61,-2,78,
  1,50,7,52,10,35,0,44,11,38,1,45,0,46,5,44,31,17,1,51,
  7,50,28,19,16,33,14,62,-13,108,-15,100,-13,101,-13,91,-12,94,-10,88,
  -16,84,-10,86,-7,83,-13,87,-19,94,1,70,0,72,-5,74,18,59,-8,102,
  -15,100,0,95,-4,75,2,72,-11,75,-3,71,15,46,-13,69,0,62,0,65,
  21,37,-15,72,9,57,16,54,0,62,12,72,24,0,15,9,8,25,13,18,
  15,9,13,19,10,37,12,18,6,29,20,33,15,30,4,45,1,58,0,62,
  7,61,12,38,11,45,15,39,11,42,13,44,16,45,12,41,10,49,30,34,
  18,42,10,55,17,51,17,46,0,89,26,-19,22,-17,26,-17,30,-25,28,-20,
  33,-23,37,-27,33,-23,40,-28,38,-17,33,-11,40,-15,41,-6,38,1,41,17,
  30,-6,27,3,26,22,37,-16,35,-4,38,-8,38,-3,37,3,38,5,42,0,
  35,16,39,22,14,48,27,37,21,60,12,68,2,97,-3,71,-6,42,-5,50,
  -3,54,-2,62,0,58,1,63,-2,72,-1,74,-9,91,-5,67,-5,27,-3,39,
  -2,44,0,46,-16,64,-8,68,-10,78,-6,77,-10,86,-12,92,-15,55,-10,60,
  -6,62,-4,65,-12,73,-8,76,-7,80,-9,88,-17,110,-11,97,-20,84,-11,79,
  -6,73,-4,74,-13,86,-13,96,-11,97,-19,117,-8,78,-5,33,-4,48,-2,53,
  -3,62,-13,71,-10,79,-12,86,-13,90,-14,97,0,0,-6,93,-6,84,-8,79,
  0,66,-1,71,0,62,-2,60,-2,59,-5,75,-3,62,-4,58,-9,66,-1,79,
  0,71,3,68,10,44,-7,62,15,36,14,40,16,27,12,29,1,44,20,36,
  18,32,5,42,1,48,10,62,17,46,9,64,-12,104,-11,97,-16,96,-7,88,
  -8,85,-7,85,-9,85,-13,88,4,66,-3,77,-3,76,-6,76,10,58,-1,76,
  -1,83,-7,99,-14,95,2,95,0,76,-5,74,0,70,-11,75,1,68,0,65,
  -14,73,3,62,4,62,-1,68,-13,75,11,55,5,64,12,70,15,6,6,19,
  7,16,12,14,18,13,13,11,13,15,15,16,12,23,13,23,15,20,14,26,
  14,44,17,40,17,47,24,17,21,21,25,22,31,27,22,29,19,35,14,50,
  10,57,7,63,-2,77,-4,82,-3,94,9,69,-12,109,36,-35,36,-34,32,-26,
  37,-30,44,-32,34,-18,34,-15,40,-15,33,-7,35,-5,33,0,38,2,33,13,
  23,35,13,58,29,-3,26,0,22,30,31,-7,35,-15,34,-3,34,3,36,-1,
  34,5,32,11,35,5,34,12,39,11,30,29,34,26,29,39,19,66,31,21,
  31,31,25,50,-17,120,-20,112,-18,114,-11,85,-15,92,-14,89,-26,71,-15,81,
  -14,80,0,68,-14,70,-24,56,-23,68,-24,50,-11,74,23,-13,26,-13,40,-15,
  49,-14,44,3,45,6,44,34,33,54,19,82,-3,75,-1,23,1,34,1,43,
  0,54,-2,55,0,61,1,64,0,68,-9,92,-14,106,-13,97,-15,90,-12,90,
  -18,88,-10,73,-9,79,-14,86,-10,73,-10,70,-10,69,-5,66,-9,64,-5,58,
  2,59,21,-10,24,-11,28,-8,28,-1,29,3,29,9,35,20,29,36,14,67
]);
const initP0 = new Int8Array([
  20,-15,2,54,3,74,20,-15,2,54,3,74,-28,127,-23,104,-6,53,-1,54,
  7,51,23,33,23,2,21,0,1,9,0,49,-37,118,5,57,-13,78,-11,65,
  1,62,12,49,-4,73,17,50,18,64,9,43,29,0,26,67,16,90,9,104,
  -46,127,-20,104,1,67,-13,78,-11,65,1,62,-6,86,-17,95,-6,61,9,45,
  -3,69,-6,81,-11,96,6,55,7,67,-5,86,2,88,0,58,-3,76,-10,94,
  5,54,4,69,-3,81,0,88,-7,67,-5,74,-4,74,-5,80,-7,72,1,58,
  0,41,0,63,0,63,0,63,-9,83,4,86,0,97,-7,72,13,41,3,62,
  0,45,-4,78,-3,96,-27,126,-28,98,-25,101,-23,67,-28,82,-20,94,-16,83,
  -22,110,-21,91,-18,102,-13,93,-29,127,-7,92,-5,89,-7,96,-13,108,-3,46,
  -1,65,-1,57,-9,93,-3,74,-9,92,-8,87,-23,126,5,54,6,60,6,59,
  6,69,-1,48,0,68,-4,69,-8,88,-2,85,-6,78,-1,75,-7,77,2,54,
  5,50,-3,68,1,50,6,42,-4,81,1,63,-4,70,0,67,2,57,-2,76,
  11,35,4,64,1,61,11,35,18,25,12,24,13,29,13,36,-10,93,-7,73,
  -2,73,13,46,9,49,-7,100,9,53,2,53,5,53,-2,61,0,56,0,56,
  -13,63,-5,60,-1,62,4,57,-6,69,4,57,14,39,4,51,13,68,3,64,
  1,61,9,63,7,50,16,39,5,44,4,52,11,48,-5,60,-1,59,0,59,
  22,33,5,44,14,43,-1,78,0,60,9,69,11,28,2,40,3,44,0,49,
  0,46,2,44,2,51,0,47,4,39,2,62,6,46,0,54,3,54,2,58,
  4,63,6,51,6,57,7,53,6,52,6,55,11,45,14,36,8,53,-1,82,
  7,55,-3,78,15,46,22,31,-1,84,25,7,30,-7,28,3,28,4,32,0,
  34,-1,30,6,30,6,32,9,31,19,26,27,26,30,37,20,28,34,17,70,
  1,67,5,59,9,67,16,30,18,32,18,35,22,29,24,31,23,38,18,43,
  20,41,11,63,9,59,9,64,-1,94,-2,89,-9,108,-6,76,-2,44,0,45,
  0,52,-3,64,-2,59,-4,70,-4,75,-8,82,-17,102,-9,77,3,24,0,42,
  0,48,0,55,-6,59,-7,71,-12,83,-11,87,-30,119,1,58,-3,29,-1,36,
  1,38,2,43,-6,55,0,58,0,64,-3,74,-10,90,0,70,-4,29,5,31,
  7,42,1,59,-2,58,-3,72,-3,81,-11,97,0,58,8,5,10,14,14,18,
  13,27,2,40,0,58,-3,70,-6,79,-8,85,0,0,-13,106,-16,106,-10,87,
  -21,114,-18,110,-14,98,-22,110,-21,106,-18,103,-21,107,-23,108,-26,112,-10,96,
  -12,95,-5,91,-9,93,-22,94,-5,86,9,67,-4,80,-10,85,-1,70,7,60,
  9,58,5,61,12,50,15,50,18,49,17,54,10,41,7,46,-1,51,7,49,
  8,52,9,41,6,47,2,55,13,41,10,44,6,50,5,53,13,49,4,63,
  6,64,-2,69,-2,59,6,70,10,44,9,31,12,43,3,53,14,34,10,38,
  -3,52,13,40,17,32,7,44,7,38,13,50,10,57,26,43,14,11,11,14,
  9,11,18,11,21,9,23,-2,32,-15,32,-15,34,-21,39,-23,42,-33,41,-31,
  46,-28,38,-12,21,29,45,-24,53,-45,48,-26,65,-43,43,-19,39,-10,30,9,
  18,26,20,27,0,57,-14,82,-5,75,-19,97,-35,125,27,0,28,0,31,-4,
  27,6,34,8,30,10,24,22,33,19,22,32,26,31,21,41,26,44,23,47,
  16,65,14,71,8,60,6,63,17,65,21,24,23,20,26,23,27,32,28,23,
  28,24,23,40,24,32,28,29,23,42,19,57,22,53,22,61,11,86,12,40,
  11,51,14,59,-4,79,-7,71,-5,69,-9,70,-8,66,-10,68,-19,73,-12,69,
  -16,70,-15,67,-20,62,-19,70,-16,66,-22,65,-20,63,9,-2,26,-9,33,-9,
  39,-7,41,-2,45,3,49,9,45,27,36,59,-6,66,-7,35,-7,42,-8,45,
  -5,48,-12,56,-6,60,-5,62,-8,66,-8,76,-5,85,-6,81,-10,77,-7,81,
  -17,80,-18,73,-4,74,-10,83,-9,71,-9,67,-1,61,-8,66,-14,66,0,59,
  2,59,21,-13,33,-14,39,-7,46,-2,51,2,60,6,61,17,55,34,42,62
]);
const initP1 = new Int8Array([
  20,-15,2,54,3,74,20,-15,2,54,3,74,-28,127,-23,104,-6,53,-1,54,
  7,51,22,25,34,0,16,0,-2,9,4,41,-29,118,2,65,-6,71,-13,79,
  5,52,9,50,-3,70,10,54,26,34,19,22,40,0,57,2,41,36,26,69,
  -45,127,-15,101,-4,76,-6,71,-13,79,5,52,6,69,-13,90,0,52,8,43,
  -2,69,-5,82,-10,96,2,59,2,75,-3,87,-3,100,1,56,-3,74,-6,85,
  0,59,-3,81,-7,86,-5,95,-1,66,-1,77,1,70,-2,86,-5,72,0,61,
  0,41,0,63,0,63,0,63,-9,83,4,86,0,97,-7,72,13,41,3,62,
  13,15,7,51,2,80,-39,127,-18,91,-17,96,-26,81,-35,98,-24,102,-23,97,
  -27,119,-24,99,-21,110,-18,102,-36,127,0,80,-5,89,-7,94,-4,92,0,39,
  0,65,-15,84,-35,127,-2,73,-12,104,-9,91,-31,127,3,55,7,56,7,55,
  8,61,-3,53,0,68,-7,74,-9,88,-13,103,-13,91,-9,89,-14,92,-8,76,
  -12,87,-23,110,-24,105,-10,78,-20,112,-17,99,-78,127,-70,127,-50,127,-46,127,
  -4,66,-5,78,-4,71,-8,72,2,59,-1,55,-7,70,-6,75,-8,89,-34,119,
  -3,75,32,20,30,22,-44,127,0,54,-5,61,0,58,-1,60,-3,61,-8,67,
  -25,84,-14,74,-5,65,5,52,2,57,0,61,-9,69,-11,70,18,55,-4,71,
  0,58,7,61,9,41,18,25,9,32,5,43,9,47,0,44,0,51,2,46,
  19,38,-4,66,15,38,12,42,9,34,0,89,4,45,10,28,10,31,33,-11,
  52,-43,18,15,28,0,35,-22,38,-25,34,0,39,-18,32,-12,102,-94,0,0,
  56,-15,33,-4,29,10,37,-5,51,-29,39,-9,52,-34,69,-58,67,-63,44,-5,
  32,7,55,-29,32,1,0,0,27,36,33,-25,34,-30,36,-28,38,-28,38,-27,
  34,-18,35,-16,34,-14,32,-8,37,-6,35,0,30,10,28,18,26,25,29,41,
  0,75,2,72,8,77,14,35,18,31,17,35,21,30,17,45,20,42,18,45,
  27,26,16,54,7,66,16,56,11,73,10,67,-10,116,-23,112,-15,71,-7,61,
  0,53,-5,66,-11,77,-9,80,-9,84,-10,87,-34,127,-21,101,-3,39,-5,53,
  -7,61,-11,75,-15,77,-17,91,-25,107,-25,111,-28,122,-11,76,-10,44,-10,52,
  -10,57,-9,58,-16,72,-7,69,-4,69,-5,74,-9,86,2,66,-9,34,1,32,
  11,31,5,52,-2,55,-2,67,0,73,-8,89,3,52,7,4,10,8,17,8,
  16,19,3,37,-1,61,-5,73,-1,70,-4,78,0,0,-21,126,-23,124,-20,110,
  -26,126,-25,124,-17,105,-27,121,-27,117,-17,102,-26,117,-27,116,-33,122,-10,95,
  -14,100,-8,95,-17,111,-28,114,-6,89,-2,80,-4,82,-9,85,-8,81,-1,72,
  5,64,1,67,9,56,0,69,1,69,7,69,-7,69,-6,67,-16,77,-2,64,
  2,61,-6,67,-3,64,2,57,-3,65,-3,66,0,62,9,51,-1,66,-2,71,
  -2,75,-1,70,-9,72,14,60,16,37,0,47,18,35,11,37,12,41,10,41,
  2,48,12,41,13,41,0,59,3,50,19,40,3,66,18,50,19,-6,18,-6,
  14,0,26,-12,31,-16,33,-25,33,-22,37,-28,39,-30,42,-30,47,-42,45,-36,
  49,-34,41,-17,32,9,69,-71,63,-63,66,-64,77,-74,54,-39,52,-35,41,-10,
  36,0,40,-1,30,14,28,26,23,37,12,55,11,65,37,-33,39,-36,40,-37,
  38,-30,46,-33,42,-30,40,-24,49,-29,38,-12,40,-10,38,-3,46,-5,31,20,
  29,30,25,44,12,48,11,49,26,45,22,22,23,22,27,21,33,20,26,28,
  30,24,27,34,18,42,25,39,18,50,12,70,21,54,14,71,11,83,25,32,
  21,49,21,54,-5,85,-6,81,-10,77,-7,81,-17,80,-18,73,-4,74,-10,83,
  -9,71,-9,67,-1,61,-8,66,-14,66,0,59,2,59,17,-10,32,-13,42,-9,
  49,-5,53,0,64,3,68,10,66,27,47,57,-5,71,0,24,-1,36,-2,42,
  -2,52,-9,57,-6,63,-4,65,-4,67,-7,82,-3,81,-3,76,-7,72,-6,78,
  -12,72,-14,68,-3,70,-6,76,-5,66,-5,62,0,57,-4,61,-9,60,1,54,
  2,58,17,-10,32,-13,42,-9,49,-5,53,0,64,3,68,10,66,27,47,57
]);
const initP2 = new Int8Array([
  20,-15,2,54,3,74,20,-15,2,54,3,74,-28,127,-23,104,-6,53,-1,54,
  7,51,29,16,25,0,14,0,-10,51,-3,62,-27,99,26,16,-4,85,-24,102,
  5,57,6,57,-17,73,14,57,20,40,20,10,29,0,54,0,37,42,12,97,
  -32,127,-22,117,-2,74,-4,85,-24,102,5,57,-6,93,-14,88,-6,44,4,55,
  -11,89,-15,103,-21,116,19,57,20,58,4,84,6,96,1,63,-5,85,-13,106,
  5,63,6,75,-3,90,-1,101,3,55,-4,79,-2,75,-12,97,-7,50,1,60,
  0,41,0,63,0,63,0,63,-9,83,4,86,0,97,-7,72,13,41,3,62,
  7,34,-9,88,-20,127,-36,127,-17,91,-14,95,-25,84,-25,86,-12,89,-17,91,
  -31,127,-14,76,-18,103,-13,90,-37,127,11,80,5,76,2,84,5,78,-6,55,
  4,61,-14,83,-37,127,-5,79,-11,104,-11,91,-30,127,0,65,-2,79,0,72,
  -4,92,-6,56,3,68,-8,71,-13,98,-4,86,-12,88,-5,82,-3,72,-4,67,
  -8,72,-16,89,-9,69,-1,59,5,66,4,57,-4,71,-2,71,2,58,-1,74,
  -4,44,-1,69,0,62,-7,51,-4,47,-6,42,-3,41,-6,53,8,76,-9,78,
  -11,83,9,52,0,67,-5,90,1,67,-15,72,-5,75,-8,80,-21,83,-21,64,
  -13,31,-25,64,-29,94,9,75,17,63,-8,74,-5,35,-2,27,13,91,3,65,
  -7,69,8,77,-10,66,3,62,-3,68,-20,81,0,30,1,7,-3,23,-21,74,
  16,66,-23,124,17,37,44,-18,50,-34,-22,127,4,39,0,42,7,34,11,29,
  8,31,6,37,7,42,3,40,8,33,13,43,13,36,4,47,3,55,2,58,
  6,60,8,44,11,44,14,42,7,48,4,56,4,52,13,37,9,49,19,58,
  10,48,12,45,0,69,20,33,8,63,35,-18,33,-25,28,-3,24,10,27,0,
  34,-14,52,-44,39,-24,19,17,31,25,36,29,24,33,34,15,30,20,22,73,
  20,34,19,31,27,44,19,16,15,36,15,36,21,28,25,21,30,20,31,12,
  27,16,24,42,0,93,14,56,15,57,26,38,-24,127,-24,115,-22,82,-9,62,
  0,53,0,59,-14,85,-13,89,-13,94,-11,92,-29,127,-21,100,-14,57,-12,67,
  -11,71,-10,77,-21,85,-16,88,-23,104,-15,98,-37,127,-10,82,-8,48,-8,61,
  -8,66,-7,70,-14,75,-10,79,-9,83,-12,92,-18,108,-4,79,-22,69,-16,75,
  -2,58,1,58,-13,78,-9,83,-4,81,-13,99,-13,81,-6,38,-13,62,-6,58,
  -2,59,-16,73,-10,76,-13,86,-9,83,-10,87,0,0,-22,127,-25,127,-25,120,
  -27,127,-19,114,-23,117,-25,118,-26,117,-24,113,-28,118,-31,120,-37,124,-10,94,
  -15,102,-10,99,-13,106,-50,127,-5,92,17,57,-5,86,-13,94,-12,91,-2,77,
  0,71,-1,73,4,64,-7,81,5,64,15,57,1,67,0,68,-10,67,1,68,
  0,77,2,64,0,68,-5,78,7,55,5,59,2,65,14,54,15,44,5,60,
  2,70,-2,76,-18,86,12,70,5,64,-12,70,11,55,5,56,0,69,2,65,
  -6,74,5,54,7,54,-6,76,-11,82,-2,77,-2,77,25,42,17,-13,16,-9,
  17,-12,27,-21,37,-30,41,-40,42,-41,48,-47,39,-32,46,-40,52,-51,46,-41,
  52,-39,43,-19,32,11,61,-55,56,-46,62,-50,81,-67,45,-20,35,-2,28,15,
  34,1,39,1,30,17,20,38,18,45,15,54,0,79,36,-16,37,-14,37,-17,
  32,1,34,15,29,15,24,25,34,22,31,16,35,18,31,28,33,41,36,28,
  27,47,21,62,18,31,19,26,36,24,24,23,27,16,24,30,31,29,22,41,
  22,42,16,60,15,52,14,60,3,78,-16,123,21,53,22,56,25,61,21,33,
  19,50,17,61,-3,78,-8,74,-9,72,-10,72,-18,75,-12,71,-11,63,-5,70,
  -17,75,-14,72,-16,67,-8,53,-14,59,-9,52,-11,68,9,-2,30,-10,31,-4,
  33,-1,33,7,31,12,37,23,31,38,20,64,-9,71,-7,37,-8,44,-11,49,
  -10,56,-12,59,-8,63,-9,67,-6,68,-10,79,-3,78,-8,74,-9,72,-10,72,
  -18,75,-12,71,-11,63,-5,70,-17,75,-14,72,-16,67,-8,53,-14,59,-9,52,
  -11,68,9,-2,30,-10,31,-4,33,-1,33,7,31,12,37,23,31,38,20,64
]);
// G050r1 Tables 9-67 and 9-68.
const rangeTabLPS = new Uint8Array([
  128,176,208,240,128,167,197,227,128,158,187,216,123,150,178,205,
  116,142,169,195,111,135,160,185,105,128,152,175,100,122,144,166,
  95,116,137,158,90,110,130,150,85,104,123,142,81,99,117,135,
  77,94,111,128,73,89,105,122,69,85,100,116,66,80,95,110,
  62,76,90,104,59,72,86,99,56,69,81,94,53,65,77,89,
  51,62,73,85,48,59,69,80,46,56,66,76,43,53,63,72,
  41,50,59,69,39,48,56,65,37,45,54,62,35,43,51,59,
  33,41,48,56,32,39,46,53,30,37,43,50,29,35,41,48,
  27,33,39,45,26,31,37,43,24,30,35,41,23,28,33,39,
  22,27,32,37,21,26,30,35,20,24,29,33,19,23,27,31,
  18,22,26,30,17,21,25,28,16,20,23,27,15,19,22,25,
  14,18,21,24,14,17,20,23,13,16,19,22,12,15,18,21,
  12,14,17,20,11,14,16,19,11,13,15,18,10,12,15,17,
  10,12,14,16,9,11,13,15,9,11,12,14,8,10,12,14,
  8,9,11,13,7,9,11,12,7,9,10,12,7,8,10,11,
  6,8,9,11,6,7,9,10,6,7,8,9,2,2,2,2
]);
const transIdxLPS = new Uint8Array([
  0,0,1,2,2,4,4,5,6,7,8,9,9,11,11,12,
  13,13,15,15,16,16,18,18,19,19,21,21,22,22,23,24,
  24,25,26,26,27,27,28,29,29,30,30,30,31,32,32,33,
  33,33,34,34,35,35,35,36,36,36,37,37,37,38,38,63
]);
const transIdxMPS = new Uint8Array([
  1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,
  17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,
  33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,
  49,50,51,52,53,54,55,56,57,58,59,60,61,62,62,63
]);
// L047d12 Table 9-32a, frame column and last flag.
const sig8 = new Uint8Array([
  0,1,2,3,4,5,5,4,4,3,3,4,4,4,5,5,
  4,4,4,4,3,3,6,7,7,7,8,9,10,9,8,7,
  7,6,11,12,13,11,6,7,8,9,14,10,9,8,6,11,
  12,13,11,6,9,14,10,9,11,12,13,11,14,10,12
]);
const last8 = new Uint8Array([
  0,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,
  2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,
  3,3,3,3,3,3,3,3,4,4,4,4,4,4,4,4,
  5,5,5,5,6,6,6,6,7,7,7,7,8,8,8
]);
// 8.5.4, 8.5.4a and 8.5.5. Matrix entries are stored row-major.
const scan4 = new Uint8Array([
  0,1,4,8,5,2,3,6,9,12,13,10,7,11,14,15
]);
const scan8 = new Uint8Array([
  0,1,8,16,9,2,3,10,17,24,32,25,18,11,4,5,
  12,19,26,33,40,48,41,34,27,20,13,6,7,14,21,28,
  35,42,49,56,57,50,43,36,29,22,15,23,30,37,44,51,
  58,59,52,45,38,31,39,46,53,60,61,54,47,55,62,63
]);
const chromaQP = new Uint8Array([
  0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,
  26,27,28,29,29,30,31,32,32,33,34,34,35,35,36,36,37,37,37,38,38,38,39,39,39,39
]);
const norm4 = new Uint8Array([
  10,16,13,11,18,14,13,20,16,
  14,23,18,16,25,20,18,29,23
]);
const norm8 = new Uint8Array([
  20,18,32,19,25,24,22,19,35,21,28,26,
  26,23,42,24,33,31,28,25,45,26,35,33,
  32,28,51,30,40,38,36,32,58,34,46,43
]);
// G050r1 8.7.2.2-3. tc0 is grouped by bS = 1, 2, 3.
const alpha = new Uint8Array([
  0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,4,4,5,6,7,8,9,10,12,13,
  15,17,20,22,25,28,32,36,40,45,50,56,63,71,80,90,101,113,127,144,162,182,203,226,255,255
]);
const beta = new Uint8Array([
  0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,2,2,2,3,3,3,3,4,4,4,
  6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13,14,14,15,15,16,16,17,17,18,18
]);
const tc0 = new Uint8Array([
  0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1,1,1,
  1,1,1,1,1,1,1,2,2,2,2,3,3,3,4,4,4,5,6,6,7,8,9,10,11,13,
  0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1,1,1,1,1,
  1,1,1,1,1,2,2,2,2,3,3,3,4,4,5,5,6,7,8,8,10,11,12,13,15,17,
  0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1,1,1,1,1,1,1,1,1,
  1,2,2,2,2,3,3,3,4,4,4,5,6,6,7,8,9,10,11,13,14,16,18,20,23,25
]);
// END SPEC TABLES

function corrupt(reason) { throw new Error('h264.corrupt: ' + reason); }
function unsupported(feature) { throw new Error('h264.unsupported: ' + feature); }
function check(x, lo, hi, what) {
  if (x < lo || x > hi) corrupt(what);
  return x;
}
function clip(x, hi) { return x < 0 ? 0 : x > hi ? hi : x; }
function sample(x) { return x < 0 ? 0 : x > 255 ? 255 : x; }

// Annex B. A run of zeros belongs to the delimiter/trailer, not to the NAL.
function splitAnnexB(bytes) {
  const units = [];
  let start = -1, zeros = 0;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b === 0) {
      zeros++;
      continue;
    }
    if (b === 1 && zeros >= 2) {
      if (start >= 0 && start < i - zeros) units.push(bytes.subarray(start, i - zeros));
      start = i + 1;
    }
    zeros = 0;
  }
  if (start >= 0 && start < bytes.length - zeros)
    units.push(bytes.subarray(start, bytes.length - zeros));
  return units;
}

// 7.3.1. Read MSB first. Keep the original EBSP intact for the caller.
class Bits {
  constructor(nal) {
    // Most large slices contain no start-code prefix or emulation
    // prevention bytes. In that case the entire RBSP is already contiguous
    // and usable for the duration of this synchronous slice. A possible
    // escape (including malformed ones) still takes the full check below.
    if (nal.length >= 128 && nal instanceof Uint8Array) {
      let i = 1;
      while ((i = nal.indexOf(0, i)) >= 0) {
        if (nal[i + 1] === 0 && nal[i + 2] <= 3) break;
        i++;
      }
      if (i < 0) {
        this.data = nal.subarray(1);
        this.end = this.data.length * 8;
        this.pos = 0;
        return;
      }
    }
    const data = this.data = new Uint8Array(nal.length - 1);
    let n = 0, zeros = 0;
    for (let i = 1; i < nal.length; i++) {
      const b = nal[i];
      if (zeros === 2) {
        if (b < 3) corrupt('unescaped start-code prefix');
        if (b === 3) {
          if (i + 1 < nal.length && nal[i + 1] > 3) corrupt('emulation prevention');
          zeros = 0;
          continue;
        }
      }
      data[n++] = b;
      zeros = b === 0 ? zeros + 1 : 0;
    }
    this.end = n * 8;
    this.pos = 0;
  }
  bit() {
    const p = this.pos++;
    if (p >= this.end) corrupt('short RBSP');
    return (this.data[p >>> 3] >> (7 - (p & 7))) & 1;
  }
  read(n) {
    let v = 0;
    while (n-- > 0) v = v * 2 + this.bit();
    return v;
  }
  ue(max = 0x7fffffff) {
    let n = 0;
    while (!this.bit()) if (++n > 31) corrupt('Exp-Golomb length');
    const v = 2 ** n - 1 + this.read(n);
    if (v > max) corrupt('Exp-Golomb value');
    return v;
  }
  se(lo = -0x40000000, hi = 0x3fffffff) {
    const u = this.ue();
    return check(u & 1 ? (u + 1) / 2 : -(u / 2), lo, hi, 'signed Exp-Golomb');
  }
  more() {
    const left = this.end - this.pos;
    return left > 8 || (this.data[this.pos >>> 3] & ((1 << left) - 1)) !== (1 << (left - 1));
  }
  finish() {
    if (this.more() || this.pos >= this.end) corrupt('RBSP trailing bits');
  }
}

// Annex E. The presentation parameters do not change the decoded planes.
function readVui(b) {
  if (b.bit() && b.read(8) === 255) b.read(32);
  if (b.bit()) b.bit();
  if (b.bit()) {
    b.read(4);
    if (b.bit()) b.read(24);
  }
  if (b.bit()) { b.ue(); b.ue(); }
  if (b.bit()) { b.read(32); b.read(32); b.bit(); }
  let hasHrd = false;
  for (let i = 0; i < 2; i++) {
    if (!b.bit()) continue;
    hasHrd = true;
    const count = b.ue(31) + 1;
    b.read(8);
    for (let j = 0; j < count; j++) { b.ue(); b.ue(); b.bit(); }
    b.read(20);
  }
  if (hasHrd) b.bit();
  b.bit();
  if (b.bit()) {
    b.bit();
    for (let i = 0; i < 6; i++) b.ue();
  }
}

// 7.3.2.1 and 7.3.2.2, including the FRExt fields.
function readSPS(b) {
  const profile = b.read(8);
  if (b.read(8) & 15) corrupt('SPS reserved bits');
  b.read(8); // level_idc
  const id = b.ue(31);
  if (profile !== 144 && profile !== 100 && profile !== 110 && profile !== 122)
    unsupported('profile ' + profile + ' / implicit chroma format');
  if (b.ue() !== 3) unsupported('chroma_format_idc other than 3');
  if (b.bit()) unsupported('residual colour transform');
  if (b.ue() || b.ue()) unsupported('bit depth above 8');
  if (b.bit()) unsupported('qpprime_y_zero_transform_bypass');
  if (b.bit()) unsupported('scaling matrices (SPS)');
  const frameBits = b.ue(12) + 4;
  if (b.ue() !== 0) unsupported('pic_order_cnt_type other than 0');
  const pocBits = b.ue(12) + 4;
  const refs = b.ue(16), gaps = b.bit();
  const cols = b.ue() + 1, rows = b.ue() + 1;
  if (!b.bit()) unsupported('field or MBAFF coding');
  b.bit(); // direct_8x8_inference_flag
  // Largest MaxFS and MaxDPB in L047d12 Table A-1. Bound allocations
  // independently of a potentially false or missing level indication.
  if (cols * rows > 36864 || cols * cols > 36864 * 8 || rows * rows > 36864 * 8 ||
      cols * rows * refs > 69120 * 1024 / 384) corrupt('picture or reference buffer size');
  const width = cols * 16, height = rows * 16;
  let left = 0, right = 0, top = 0, bottom = 0;
  if (b.bit()) {
    left = b.ue(); right = b.ue(); top = b.ue(); bottom = b.ue();
    if (left + right >= width || top + bottom >= height) corrupt('crop rectangle');
  }
  if (b.bit()) readVui(b);
  b.finish();
  return { id, frameBits, pocBits, refs, gaps, cols, rows, width, height, left, top,
    outWidth: width - left - right, outHeight: height - top - bottom };
}

function readPPS(b) {
  const id = b.ue(255), seq = b.ue(31);
  if (!b.bit()) unsupported('CAVLC');
  const bottomPoc = b.bit();
  if (b.ue()) unsupported('FMO/ASO (slice groups)');
  const active = b.ue(31) + 1;
  b.ue(31); // list 1
  const weighted = b.bit();
  check(b.read(2), 0, 2, 'weighted_bipred_idc');
  const initial = 26 + b.se(-26, 25);
  b.se(-26, 25);
  const cbOffset = b.se(-12, 12);
  const filterControl = b.bit(), constrained = b.bit(), redundant = b.bit();
  let allow8 = 0, crOffset = cbOffset;
  if (b.more()) {
    allow8 = b.bit();
    if (b.bit()) unsupported('scaling matrices (PPS)');
    crOffset = b.se(-12, 12);
  }
  b.finish();
  return { id, seq, bottomPoc, active, weighted, initial, cbOffset, crOffset,
    filterControl, constrained, redundant, allow8 };
}

// Slice syntax (7.3.3).
function readWeights(b, active) {
  const yShift = b.ue(7), cShift = b.ue(7);
  const weights = new Int16Array(9 * active);
  let j = 0;
  for (let i = 0; i < active; i++) {
    let present = 0;
    for (let k = 0; k < 3; k++) {
      if (k < 2) present = b.bit();
      const shift = k ? cShift : yShift;
      weights[j++] = shift;
      weights[j++] = present ? b.se(-128, 127) : 1 << shift;
      weights[j++] = present ? b.se(-128, 127) : 0;
    }
  }
  return weights;
}

function readSlice(b, header, sequences, parameters) {
  const idr = (header & 31) === 5, reference = !!(header & 96);
  const first = b.ue(), rawType = b.ue(9), type = rawType % 5;
  if (type === 1) unsupported('B slices');
  if (type > 2) unsupported('SP/SI slices');
  const isI = type === 2, uniform = rawType >= 5;
  const p = parameters[b.ue(255)], s = p && sequences[p.seq];
  if (!p || !s) corrupt('missing parameter set');
  if (first >= s.cols * s.rows) corrupt('first_mb_in_slice');
  const frameNum = b.read(s.frameBits);
  if (idr && (!isI || !reference || frameNum !== 0)) corrupt('IDR header');
  const idrId = idr ? b.ue(65535) : -1;
  const lsb = b.read(s.pocBits), bottom = p.bottomPoc ? b.se() : 0;
  if (p.redundant && b.ue(127)) unsupported('redundant coded picture');

  let active = 0, reorder = null, weights = null;
  if (!isI) {
    active = b.bit() ? 1 + b.ue(15) : p.active;
    if (active > 16) corrupt('active reference count');
    if (b.bit()) {
      reorder = [];
      for (let op = b.ue(3); op !== 3; op = b.ue(3)) {
        if (reorder.length >= active) corrupt('reference reordering');
        reorder.push([op, b.ue(op === 2 ? 15 : (1 << s.frameBits) - 1)]);
      }
    }
    if (p.weighted) weights = readWeights(b, active);
  }
  let marking = null, long = -1, reset = false, noPrior = 0;
  if (idr) {
    noPrior = b.bit(); // no_output_of_prior_pics_flag
    if (b.bit()) long = 0;
  } else if (reference && b.bit()) {
    marking = [];
    let operations = 0;
    for (let op = b.ue(6); op; op = b.ue(6)) {
      if (marking.length >= 64) corrupt('reference marking length');
      // 7.4.3.3. A reset excludes operations 1..3. Operations 4..6
      // each have just one possible target for a frame picture.
      if (op >= 4 && (operations & (1 << op))) corrupt('repeated marking operation');
      operations |= 1 << op;
      if ((operations & 32) && (operations & 14)) corrupt('conflicting reset');
      const diff = op === 1 || op === 3 ? 1 + b.ue((1 << s.frameBits) - 1) : 0;
      const index = op === 2 || op === 3 || op === 6 ? b.ue(15) : op === 4 ? b.ue(s.refs) : 0;
      if (op === 5) reset = true;
      if (op === 6) long = index;
      marking.push([op, diff, index]);
    }
  }
  const init = isI ? 0 : b.ue(2) + 1;
  const qp = check(p.initial + b.se(), 0, 51, 'SliceQPY');
  const disable = p.filterControl ? b.ue(2) : 0;
  const offsets = p.filterControl && disable !== 1;
  const offA = offsets ? b.se(-6, 6) * 2 : 0;
  const offB = offsets ? b.se(-6, 6) * 2 : 0;
  while (b.pos & 7) if (!b.bit()) corrupt('CABAC alignment');
  return { p, s, first, idr, reference, isI, uniform, frameNum, idrId, lsb, bottom, active,
    reorder, weights, marking, long, reset, noPrior, init, qp, disable, offA, offB };
}

// 7.4.3.3. All slices have the same decoded reference picture marking,
// even when their prediction lists and other slice parameters differ.
function sameMarking(first, next) {
  if (first.long !== next.long || first.noPrior !== next.noPrior) return false;
  const a = first.marking, b = next.marking;
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++)
    for (let j = 0; j < 3; j++) if (a[i][j] !== b[i][j]) return false;
  return true;
}

// Decoded reference pictures and picture order (8.2).
class References {
  constructor() {
    this.frames = [];
    this.count = 0;
    this.maxLong = -1;
    this.lastFrame = -1;
    this.prevLsb = 0;
    this.prevMsb = 0;
  }
  slide(capacity) {
    const frames = this.frames;
    if (frames.length < capacity) return;
    // Insertion order on the short-term subsequence is FrameNumWrap order.
    const oldest = frames.findIndex(f => f.long < 0);
    if (oldest < 0) corrupt('full long-term reference buffer');
    const retired = frames.splice(oldest, 1)[0];
    // A restored checkpoint still owns these pixels. Never offer them
    // as scratch space or overwrite them to hold a new reference.
    return retired.saved ? null : retired.planes;
  }
  begin(h) {
    const { s, frameNum, lsb } = h;
    const frames = this.frames;
    if (h.idr) {
      frames.length = 0;
      this.maxLong = h.long;
      this.prevLsb = this.prevMsb = 0;
    } else if (this.lastFrame >= 0) {
      if (frameNum === this.lastFrame) corrupt('repeated reference frame_num');
      const mod = 1 << s.frameBits;
      const gap = (frameNum - this.lastFrame - 1) & (mod - 1);
      if (gap && !s.gaps) corrupt('gap in frame_num');
      // A gap longer than the buffer can only leave the last short-term
      // entries. Non-existing references must never be used for prediction.
      for (let i = h.reference ? Math.min(gap, s.refs) : 0; i > 0; i--) {
        this.slide(s.refs);
        frames.push({ num: (frameNum - i) & (mod - 1), long: -1, planes: null });
      }
    }
    for (let i = 0; i < frames.length; i++) {
      const f = frames[i];
      f.slot = i;
      f.picNum = f.num <= frameNum ? f.num : f.num - (1 << s.frameBits);
      if (f.planes && (f.width !== s.width || f.height !== s.height))
        corrupt('reference dimensions');
    }
    const span = 1 << s.pocBits;
    const d = lsb - this.prevLsb;
    const msb = this.prevMsb + (d <= -span / 2 ? span : d > span / 2 ? -span : 0);
    const top = msb + lsb, poc = top + Math.min(0, h.bottom);
    if (h.idr && poc !== 0) corrupt('IDR picture order count');
    if (h.reference) {
      this.prevMsb = h.reset ? 0 : msb;
      this.prevLsb = h.reset ? top - poc : lsb;
      this.lastFrame = h.reset ? 0 : frameNum;
    }
    return h.reset ? 0 : poc;
  }
  list(h) {
    if (h.isI) return null;
    const frames = this.frames;
    const list = frames.slice().sort((a, b) =>
      a.long < 0 && b.long < 0 ? b.picNum - a.picNum : a.long - b.long);
    if (h.reorder) {
      let pred = h.frameNum, pos = 0;
      const mod = 1 << h.s.frameBits;
      for (const [op, v] of h.reorder) {
        let target;
        if (op === 2) {
          target = frames.find(f => f.long === v);
        } else {
          pred = (pred + (op ? v + 1 : -v - 1)) & (mod - 1);
          target = frames.find(f => f.long < 0 && f.num === pred);
        }
        if (!target || !target.planes) corrupt('reference reordering target');
        const duplicate = list.indexOf(target, pos);
        if (duplicate >= 0) list.splice(duplicate, 1);
        list.splice(pos++, 0, target);
      }
    }
    list.length = Math.min(list.length, h.active);
    return list;
  }
  mark(h, planes, hidden) {
    if (!h.reference) return hidden ? planes : null;
    const frames = this.frames, s = h.s;
    let retired;
    if (h.marking) {
      for (const [op, diff, index] of h.marking) {
        if (op === 4) {
          this.maxLong = index - 1;
          for (let i = frames.length - 1; i >= 0; i--)
            if (frames[i].long > this.maxLong) frames.splice(i, 1);
        } else if (op === 5) {
          frames.length = 0;
          this.maxLong = -1;
        } else {
          if (op !== 1) {
            if (index > this.maxLong) corrupt('long-term reference index');
            const prior = frames.findIndex(f => f.long === index);
            if (prior >= 0) frames.splice(prior, 1);
            else if (op === 2) corrupt('missing long-term reference');
          }
          if (op === 1 || op === 3) {
            const at = frames.findIndex(f => f.long < 0 && f.picNum === h.frameNum - diff);
            if (at < 0 || (op === 3 && !frames[at].planes)) corrupt('missing short-term reference');
            if (op === 1) frames.splice(at, 1);
            else frames[at].long = index;
          }
        }
      }
    } else if (!h.idr) {
      retired = this.slide(s.refs);
    }
    if (frames.length >= s.refs) corrupt('reference count');
    // A worker may transfer the output at once. Keep a private reference
    // copy when the full planes will be published, reusing the buffers
    // of the picture just evicted by the sliding window.
    if (!hidden && s.width === s.outWidth && s.height === s.outHeight) {
      if (retired) {
        for (let k = 0; k < 3; k++) retired[k].set(planes[k]);
        planes = retired;
      } else {
        planes = [planes[0].slice(), planes[1].slice(), planes[2].slice()];
      }
    }
    frames.push({ num: h.reset ? 0 : h.frameNum, long: h.long, width: s.width,
      height: s.height, planes, slot: -1, picNum: 0 });
    // A skipped output never escapes the worker. Keep its planes as the
    // reference and offer the evicted storage for the next picture.
    return hidden ? retired : null;
  }
}

// Context-adaptive binary arithmetic decoding (9.3).
const initPairs = [initI, initP0, initP1, initP2];
const afterMPS = new Uint8Array(128), afterLPS = new Uint8Array(128);
for (let j = 0; j < 128; j++) {
  const state = j >> 1, mps = j & 1;
  afterMPS[j] = transIdxMPS[state] * 2 + mps;
  afterLPS[j] = transIdxLPS[state] * 2 + (state ? mps : 1 - mps);
}

class Cabac {
  constructor(b, h) {
    this.data = b.data;
    this.end = b.end;
    // No slice survives a synchronous Frame.slice call. The next
    // slice reinitializes every context even after a decoding error.
    this.ctx = contexts;
    this.reloadAt = 0;
    this.base = 0;
    const pairs = initPairs[h.init];
    for (let i = 0; i < 460; i++) {
      const v = Math.max(1, Math.min(126, ((pairs[i * 2] * h.qp) >> 4) + pairs[i * 2 + 1]));
      this.ctx[i] = v < 64 ? 2 * (63 - v) : 2 * (v - 64) + 1;
    }
    this.start(b.pos >>> 3);
  }
  start(at) {
    // codIOffset has 15 extra low bits. Refill one byte per eight shifts.
    // pos always counts only bits logically consumed, including the first 9.
    this.range = 510;
    this.offset = (this.data[at] << 16) | (this.data[at + 1] << 8) | this.data[at + 2];
    this.pos = at * 8 + 9;
    if (this.pos > this.end || this.offset >= 510 << 15) corrupt('CABAC initial offset');
  }
  shift(n) {
    const free = ((this.pos - 1) & 7) + n;
    this.pos += n;
    if (this.pos > this.end) corrupt('short CABAC slice');
    let value = this.offset << n;
    if (free >= 8) value |= this.data[(this.pos + 7) >>> 3] << (free - 8);
    this.offset = value;
  }
  bin(index) {
    const state = this.ctx[index];
    const lps = rangeTabLPS[((state & 126) << 1) + ((this.range >> 6) & 3)];
    let range = this.range - lps;
    if (this.offset < (range << 15)) {
      this.ctx[index] = afterMPS[state];
      if (range < 256) {
        range <<= 1;
        this.shift(1);
      }
      this.range = range;
      return state & 1;
    }
    this.offset -= range << 15;
    this.ctx[index] = afterLPS[state];
    const n = Math.clz32(lps) - 23;
    this.range = lps << n;
    this.shift(n);
    return (state & 1) ^ 1;
  }
  bypass() {
    this.shift(1);
    const limit = this.range << 15;
    if (this.offset < limit) return 0;
    this.offset -= limit;
    return 1;
  }
  terminate() {
    this.range -= 2;
    if (this.offset >= this.range << 15) return true;
    if (this.range < 256) {
      this.range <<= 1;
      this.shift(1);
    }
    return false;
  }
  suffix(k) {
    let v = 0;
    while (this.bypass()) {
      if (k >= 15) corrupt('CABAC escape length');
      v += 1 << k++;
    }
    while (k > 0) v += this.bypass() << --k;
    return v;
  }
  // Return a luma/chroma pattern in the low four / next two bits.
  pattern(a, b) {
    // Missing neighbours use 15: their four luma conditions and both
    // chroma conditions are all zero (9.3.3.1.1.4).
    const tl = this.bin(76 - ((a >> 1) & 1) - ((b >> 1) & 2));
    const tr = this.bin(76 - tl - ((b >> 2) & 2));
    const bl = this.bin(76 - ((a >> 3) & 1) - 2 * tl);
    const br = this.bin(76 - bl - 2 * tr);
    const luma = tl + 2 * tr + 4 * bl + 8 * br;
    if (!this.bin(77 + (a >= 16) + 2 * (b >= 16))) return luma;
    return luma + 16 + 16 * this.bin(81 + (a >= 32) + 2 * (b >= 32));
  }
  qpChange(prev) {
    if (!this.bin(60 + prev)) return 0;
    let count = 1;
    if (this.bin(62)) {
      count++;
      while (this.bin(63)) if (++count > 52) corrupt('mb_qp_delta');
    }
    if (count === 51) corrupt('mb_qp_delta');
    return count & 1 ? (count + 1) >> 1 : -(count >> 1);
  }
  // 7.3.5.3.2, 9.3.3.1.3. The coded block flag, if present, was one.
  // Gather significant positions, then decode levels in descending order.
  // Ordinary levels are scaled here. Separate DC blocks use raw levels
  // until after their 4x4 transformation.
  coefficients(cat, dest, qp) {
    const start = this.pos >>> 3;
    if (start >= this.reloadAt) {
      // One block has <=126 significance bins and <=64 levels with
      // 14 regular bins, a bounded suffix and a sign each. Even at
      // seven bits per bin this needs less than 2048 bytes. Slide a
      // fixed window on large NAL units. Padding is never counted.
      const end = Math.min(this.data.length, start + staged.length - 2048);
      staged.set(this.data.subarray(start, end));
      staged.fill(0, end-start, end-start+2048);
      this.reloadAt = end === this.data.length ? Infinity : end - 2048;
      this.base = start * 8;
    }
    const last = wasm.coefficients(cat, qp, levelBase[cat], this.pos - this.base,
      this.range, this.offset, Math.min(this.end - this.base, staged.length * 8));
    if (last < 0) corrupt(last === -1 ? 'short CABAC slice' :
      last === -2 ? 'CABAC escape length' : 'coefficient level');
    this.pos = registers[0] + this.base;
    this.range = registers[1];
    this.offset = registers[2];
    if (dest !== coefficients) dest.set(cat === 5 ? coefficients : smallCoefficients);
    return last;
  }
}

// Context offsets from FRExt Tables 9-24 and 9-30, indexed by ctxBlockCat.
const sigBase = [105, 120, 134, 149, 152, 402];
const lastBase = [166, 181, 195, 210, 213, 417];
const levelBase = [227, 237, 247, 257, 266, 426];

// 8.5.5. With weightScale = 16, cancel the factor against the shift
// by four. For 8x8 and separate DC blocks two bits remain to round.
const scale4 = new Int32Array(52 * 16), scale8 = new Int32Array(52 * 64);
for (let qp = 0; qp <= 51; qp++) {
  const shift = (qp / 6) | 0, m = qp % 6;
  for (let k = 0; k < 16; k++) {
    const i = (k >> 2) & 1, j = k & 1;
    scale4[qp * 16 + k] = norm4[3 * m + (i === j ? i : 2)] << shift;
  }
  for (let k = 0; k < 64; k++) {
    const i = (k >> 3) & 3, j = k & 3;
    let col;
    if (!i && !j) col = 0;
    else if (i & j & 1) col = 1;
    else if (i === 2 && j === 2) col = 2;
    else if ((!i && (j & 1)) || (!j && (i & 1))) col = 3;
    else if (!((i | j) & 1)) col = 4;
    else col = 5;
    scale8[qp * 64 + k] = norm8[6 * m + col] << shift;
  }
}

// Inverse transforms and addition (8.5.6 through 8.5.9).
// Both luma Intra_16x16 and 4:4:4 chroma use the same 4x4 DC matrix.
function scaleDC(v, m) {
  // Both the transformed and the scaled values must fit in 16 bits.
  // Check the first before the multiply to keep the shift in range.
  if (v < -32768 || v > 32767) corrupt('DC transform');
  return check((v * m + 2) >> 2, -32768, 32767, 'scaled DC');
}

function transformDC(d, qp) {
  for (let i = 0; i < 16; i += 4) {
    const a = d[i] + d[i + 1], b = d[i] - d[i + 1];
    const c = d[i + 2] + d[i + 3], e = d[i + 2] - d[i + 3];
    d[i] = a + c;
    d[i + 1] = a - c;
    d[i + 2] = b - e;
    d[i + 3] = b + e;
  }
  const m = scale4[qp * 16];
  for (let i = 0; i < 4; i++) {
    const a = d[i] + d[i + 4], b = d[i] - d[i + 4];
    const c = d[i + 8] + d[i + 12], e = d[i + 8] - d[i + 12];
    d[i] = scaleDC(a + c, m);
    d[i + 4] = scaleDC(a - c, m);
    d[i + 8] = scaleDC(b - e, m);
    d[i + 12] = scaleDC(b + e, m);
  }
}

function addConstant(dst, at, stride, size, dc) {
  const r = (dc + 32) >> 6;
  if (!r) return;
  for (let y = 0; y < size; y++, at += stride) {
    for (let j = at; j < at + size; j++) dst[j] = sample(dst[j] + r);
  }
}

function add4(dst, at, w, d) {
  for (let i = 0; i < 16; i += 4) {
    const e0 = d[i] + d[i + 2], e1 = d[i] - d[i + 2];
    const e2 = (d[i + 1] >> 1) - d[i + 3], e3 = d[i + 1] + (d[i + 3] >> 1);
    d[i] = e0 + e3;
    d[i + 1] = e1 + e2;
    d[i + 2] = e1 - e2;
    d[i + 3] = e0 - e3;
  }
  for (let i = 0; i < 4; i++, at++) {
    const g0 = d[i] + d[i + 8] + 32, g1 = d[i] - d[i + 8] + 32;
    const g2 = (d[i + 4] >> 1) - d[i + 12], g3 = d[i + 4] + (d[i + 12] >> 1);
    dst[at] = sample(dst[at] + ((g0 + g3) >> 6));
    dst[at + w] = sample(dst[at + w] + ((g1 + g2) >> 6));
    dst[at + w * 2] = sample(dst[at + w * 2] + ((g1 - g2) >> 6));
    dst[at + w * 3] = sample(dst[at + w * 3] + ((g0 - g3) >> 6));
  }
}

function transform8(d, i, step) {
  const a = d[i], b = d[i + step], c = d[i + 2 * step], e = d[i + 3 * step];
  const h = d[i + 4 * step], j = d[i + 5 * step], k = d[i + 6 * step], l = d[i + 7 * step];
  const e0 = a + h, e2 = a - h, e4 = (c >> 1) - k, e6 = c + (k >> 1);
  const e1 = j - e - l - (l >> 1), e3 = b + l - e - (e >> 1);
  const e5 = l - b + j + (j >> 1), e7 = e + j + b + (b >> 1);
  const f0 = e0 + e6, f2 = e2 + e4, f4 = e2 - e4, f6 = e0 - e6;
  const f1 = e1 + (e7 >> 2), f3 = e3 + (e5 >> 2);
  const f5 = (e3 >> 2) - e5, f7 = e7 - (e1 >> 2);
  d[i] = f0 + f7;
  d[i + step] = f2 + f5;
  d[i + 2 * step] = f4 + f3;
  d[i + 3 * step] = f6 + f1;
  d[i + 4 * step] = f6 - f1;
  d[i + 5 * step] = f4 - f3;
  d[i + 6 * step] = f2 - f5;
  d[i + 7 * step] = f0 - f7;
}

function add8(dst, at, w, d) {
  for (let i = 0; i < 64; i += 8) transform8(d, i, 1);
  for (let i = 0; i < 8; i++) transform8(d, i, 8);
  let k = 0;
  for (let y = 0; y < 8; y++, at += w) {
    for (let j = at; j < at + 8; j++) dst[j] = sample(dst[j] + ((d[k++] + 32) >> 6));
  }
}

// Intra prediction (8.3).
// All square predictions start at multiples of four and use a stride
// divisible by sixteen. A repeated byte is independent of endianness.
function fillSquare(words, at, w, n, v) {
  const x = Math.imul(v, 0x01010101);
  let p = at >> 2, step = w >> 2;
  if (n === 4) {
    words[p] = words[p + step] = words[p + 2*step] = words[p + 3*step] = x;
  } else if (n === 8) {
    for (let y = 0; y < 8; y++, p += step) words[p] = words[p+1] = x;
  } else {
    for (let y = 0; y < 16; y++, p += step)
      words[p] = words[p+1] = words[p+2] = words[p+3] = x;
  }
}

// Indices below use the luma numbering of the prediction modes. The 4:4:4
// plane predictor has xCF = yCF = 4 and reduces to the luma formula.
function predict16(dst, words, at, w, mode, left, top, corner, chroma) {
  if (mode === 0) {
    if (!top) corrupt('vertical prediction');
    const row = (at - w) >> 2;
    const a = words[row], b = words[row+1], c = words[row+2], d = words[row+3];
    for (let y = 0, p = at >> 2; y < 16; y++, p += w >> 2) {
      words[p] = a; words[p+1] = b; words[p+2] = c; words[p+3] = d;
    }
  } else if (mode === 1) {
    if (!left) corrupt('horizontal prediction');
    for (let y = 0; y < 16; y++, at += w) {
      const v = Math.imul(dst[at - 1], 0x01010101), p = at >> 2;
      words[p] = words[p+1] = words[p+2] = words[p+3] = v;
    }
  } else if (mode === 3) {
    if (!top || !left || !corner) corrupt('plane prediction');
    let h = 0, v = 0;
    for (let k = 1; k <= 8; k++) {
      h += k * (dst[at - w + 7 + k] - dst[at - w + 7 - k]);
      v += k * (dst[at + (7 + k) * w - 1] - dst[at + (7 - k) * w - 1]);
    }
    const b = (5 * h + 32) >> 6, c = (5 * v + 32) >> 6;
    let a = 16 * (dst[at - w + 15] + dst[at + 15 * w - 1]) + 16 - 7 * (b + c);
    if (!(b | c)) return fillSquare(words, at, w, 16, sample(a >> 5));
    for (let y = 0; y < 16; y++, at += w, a += c)
      for (let x = 0; x < 16; x++) dst[at + x] = sample((a + b * x) >> 5);
  } else if (!top && !left) {
    fillSquare(words, at, w, 16, 128);
  } else if (!chroma) {
    let sum = 0;
    if (top) for (let i = 0; i < 16; i++) sum += dst[at - w + i];
    if (left) for (let i = 0; i < 16; i++) sum += dst[at + i * w - 1];
    fillSquare(words, at, w, 16, left && top ? (sum + 16) >> 5 : (sum + 8) >> 4);
  } else {
    // Intra_Chroma_DC (8-86..95): reference the outer edges of the
    // whole macroblock separately for each 4x4 prediction.
    // The top edge is the same for all four groups of rows.
    const i = at - w;
    const t0 = top ? dst[i] + dst[i+1] + dst[i+2] + dst[i+3] : 0;
    const t1 = top ? dst[i+4] + dst[i+5] + dst[i+6] + dst[i+7] : 0;
    const t2 = top ? dst[i+8] + dst[i+9] + dst[i+10] + dst[i+11] : 0;
    const t3 = top ? dst[i+12] + dst[i+13] + dst[i+14] + dst[i+15] : 0;
    const step = w >> 2;
    for (let y = 0, p = at >> 2; y < 16; y += 4) {
      const j = at + y * w - 1;
      const l = left ? dst[j] + dst[j+w] + dst[j+2*w] + dst[j+3*w] : 0;
      const dc = !left ? (t0 + 2) >> 2 : !top || y ? (l + 2) >> 2 : (l + t0 + 4) >> 3;
      const a = Math.imul(dc, 0x01010101);
      let b = a, c = a, d = a;
      if (top) {
        const add = left && y ? l + 4 : 2, shift = left && y ? 3 : 2;
        b = Math.imul((t1 + add) >> shift, 0x01010101);
        c = Math.imul((t2 + add) >> shift, 0x01010101);
        d = Math.imul((t3 + add) >> shift, 0x01010101);
      }
      for (let r = 0; r < 4; r++, p += step) {
        words[p] = a; words[p+1] = b; words[p+2] = c; words[p+3] = d;
      }
    }
  }
}

// Store the edge as left (bottom to top), corner, top (left to right).
// Its continuation past the last sample also handles the end cases of
// diagonal down-left and horizontal-up without reading a future block.
const origin = 17;
function smooth(e, i) { return (e[i - 1] + 2 * e[i] + e[i + 1] + 2) >> 2; }

function predictSmall(f, at, k, block, n, mode) {
  const dst = f.planes[0], w = f.width;
  const x0 = (block & 3) * 4, y0 = block & 12;
  const left = x0 !== 0 || f.left;
  const top = y0 !== 0 || f.top;
  const corner = x0 ? top : y0 ? left : f.corner;
  if ((!top && mode !== 1 && mode !== 2 && mode !== 8) ||
      (!left && (mode === 1 || mode === 8 || (mode >= 4 && mode <= 6))) ||
      (!corner && mode >= 4 && mode <= 6)) corrupt('intra reference samples');

  const o = origin;
  let e = f.edge;
  if (corner) e[o] = dst[at - w - 1];
  if (left) for (let i = 0; i < n; i++) e[o - 1 - i] = dst[at - 1 + i * w];
  if (top) {
    const right = x0 + n === 16 ? !y0 && f.right : n === 8 || (k !== 3 && k !== 11);
    for (let i = 0; i < n; i++) e[o + 1 + i] = dst[at - w + i];
    for (let i = n; i < 2*n; i++) e[o + 1 + i] = right ? dst[at - w + i] : e[o + n];
  }

  if (n === 8) {
    const r = f.filtered;
    if (corner) r[o] = ((left ? e[o-1] : e[o]) + 2 * e[o] + (top ? e[o+1] : e[o]) + 2) >> 2;
    if (top) {
      if (!corner) e[o] = e[o + 1];
      e[o + 17] = e[o + 16];
      for (let i = 1; i <= 16; i++) r[o + i] = smooth(e, o + i);
    }
    if (left) {
      if (!corner) e[o] = e[o - 1];
      e[o - 9] = e[o - 8];
      for (let i = 1; i <= 8; i++) r[o - i] = smooth(e, o - i);
    }
    e = r;
  }
  if (mode === 2) {
    let sum = 0;
    if (left) for (let i = 1; i <= n; i++) sum += e[o - i];
    if (top) for (let i = 1; i <= n; i++) sum += e[o + i];
    const count = (left + top) * n;
    fillSquare(f.words[0], at, w, n, count ? ((sum + count / 2) / count) | 0 : 128);
    return;
  }
  if (mode === 3) e[o + 2*n + 1] = e[o + 2*n];
  if (mode === 8) for (let i = n + 1; i <= 2*n; i++) e[o - i] = e[o - n];

  for (let y = 0; y < n; y++, at += w) {
    for (let x = 0; x < n; x++) {
      let v;
      if (mode === 0) v = e[o + 1 + x];
      else if (mode === 1) v = e[o - 1 - y];
      else if (mode === 3) v = smooth(e, o + 2 + x + y);
      else if (mode === 4) v = smooth(e, o + x - y);
      else if (mode <= 6) {
        const dir = mode === 5 ? 1 : -1;
        const z = mode === 5 ? 2*x - y : 2*y - x;
        if (z < 0) v = smooth(e, o + dir * (z + 1));
        else if (z & 1) v = smooth(e, o + dir * ((z + 1) >> 1));
        else {
          const i = o + dir * (z >> 1);
          v = (e[i] + e[i + dir] + 1) >> 1;
        }
      } else {
        const dir = mode === 7 ? 1 : -1;
        const z = mode === 7 ? 2*x + y : 2*y + x;
        const i = o + dir * (1 + (z >> 1));
        v = z & 1 ? smooth(e, i + dir) : (e[i] + e[i + dir] + 1) >> 1;
      }
      dst[at + x] = v;
    }
  }
}

// Picture and block state (6.4, 7.3.4 and 7.3.5).
const SKIP = 0, INTER = 1, NXN = 2, I16 = 3, PCM = 4;
const nativeLE = new Uint8Array(Uint32Array.of(1).buffer)[0] === 1;
// Raster number of each 4x4 block, in syntax order (6.4.3, 8-249a/b).
const raster = new Uint8Array(16);
for (let i = 0; i < 16; i++)
  raster[i] = (i & 1) + ((i & 2) << 1) + ((i & 4) >> 1) + (i & 8);

// Next to its planes, a picture in the memory of its kernel has room for
// one block of a reference: the samples with their margin (21 rows of 24)
// and the first pass of the luma filter (21 rows of 16 halfwords).
const BLOCK = 512 + 21 * 32;
// Cache at most one released metadata buffer, never any public output.
// A decoder holding a partial multislice picture owns its buffer until
// that picture completes. Separate decoders can therefore interleave.
let spareGrid = null;
class Frame {
  constructor(h, poc, list, spare, hidden) {
    const s = h.s, count = s.cols * s.rows, size = s.width * s.height;
    this.header = h;
    this.poc = poc;
    this.width = s.width;
    this.height = s.height;
    this.cols = s.cols;
    this.count = count;
    this.next = 0;
    // One contiguous copy handles all zero-vector predictions from this
    // reference. The new picture always owns its plane buffers.
    const seed = this.seed = list && list[0] && !h.weights ? list[0].planes : null;
    // Large hidden pictures can use their own prediction planes as
    // filter memory. Keep padding and commands within one extra page
    // per retained picture. Small pictures use the shared stripe.
    const pages = Math.ceil((3 * size + 160 * s.cols + 208 + BLOCK) / 65536);
    const inPlace = hidden && size >= 262144 && s.refs <= 4 && pages * 65536 - 3 * size <= 65536;
    if (spare && spare.filterInPlace && spare.commands.length < 40 * s.cols) spare = null;
    if (inPlace && !(spare && spare.filterInPlace && spare[0].length === size)) {
      const direct = allocateKernel(pages), buf = direct.memory.buffer;
      this.planes = [0,1,2].map(k => new Uint8Array(buf,k * size,size));
      this.planes.filterInPlace = direct;
      this.planes.commands = new Int32Array(buf,3 * size + 208 + BLOCK);
      new Uint8Array(buf,3 * size,208).set(limits);
      this.planes.block = new Uint8Array(buf,3 * size + 208,512);
      if (seed) for (let k=0;k<3;k++) this.planes[k].set(seed[k]);
    } else if (spare && spare[0].length === size) {
      this.planes = spare;
      for (let k = 0; k < 3; k++) {
        if (seed) spare[k].set(seed[k]);
        else spare[k].fill(0);
      }
    } else {
      this.planes = seed ?
        [new Uint8Array(seed[0]), new Uint8Array(seed[1]), new Uint8Array(seed[2])] :
        [new Uint8Array(size), new Uint8Array(size), new Uint8Array(size)];
    }
    this.words = this.planes.map(p => new Uint32Array(p.buffer,p.byteOffset,p.length >> 2));
    const blocks = count * 16;
    const grid = this.grid = spareGrid && spareGrid.length === 201 * count
      ? spareGrid.fill(0) : new Uint8Array(201 * count);
    spareGrid = null;
    const buf = grid.buffer;
    this.vx = new Int16Array(buf, 0, blocks);
    this.vy = new Int16Array(buf, 2*blocks, blocks);
    this.dx = new Int16Array(buf, 4*blocks, blocks);
    this.dy = new Int16Array(buf, 6*blocks, blocks);
    this.modes = new Uint8Array(buf, 8*blocks, blocks).fill(2);
    this.coded = new Uint8Array(buf, 9*blocks, blocks);
    this.ref = new Int8Array(buf, 10*blocks, blocks).fill(-1);
    this.ref32 = new Int32Array(buf, 10*blocks, blocks >> 2);
    this.slot = new Int8Array(buf, 11*blocks, blocks);
    this.slot32 = new Int32Array(buf, 11*blocks, blocks >> 2);
    this.contextFlags = new Uint16Array(buf, 12*blocks, count);
    this.kind = new Uint8Array(buf, 194*count, count);
    this.big = new Uint8Array(buf, 195*count, count);
    this.cbp = new Uint8Array(buf, 196*count, count);
    this.chromaMode = new Uint8Array(buf, 197*count, count);
    this.qy = new Uint8Array(buf, 198*count, count);
    this.qb = new Uint8Array(buf, 199*count, count);
    this.qr = new Uint8Array(buf, 200*count, count);
    this.slices = [];
    this.uniform = false;
    this.mixed = false;

    // Reused scratch space for syntax, transforms and prediction.
    this.coeff = coefficients;
    this.dc = [new Int32Array(16), new Int32Array(16), new Int32Array(16)];
    this.edge = new Uint8Array(35);
    this.filtered = new Uint8Array(35);
    this.sub = new Uint8Array(4);
    this.partRef = new Uint8Array(4);
    this.kernel = this.planes.filterInPlace || null;
    this.pad = this.kernel ? this.planes.block : new Uint8Array(21 * 21);
    this.padWords = this.kernel && new Uint32Array(this.pad.buffer, this.pad.byteOffset, 128);
    this.half = new Int32Array(21 * 16);
    this.a = this.b = this.c = this.d = -1;
    this.left = this.top = this.corner = this.right = false;
    this.h = h;
    this.cabac = null;
    this.list = null;
    this.mb = this.x = this.y = this.at = this.qp = this.prevChange = 0;
  }

  slice(h, b, list) {
    const first = h.first, cols = this.cols;
    if (h.uniform) this.uniform = true;
    if (h.isI !== this.header.isI) this.mixed = true;
    if (this.mixed && this.uniform) corrupt('inconsistent slice types');
    this.h = h;
    this.list = list;
    this.slices.push(h);
    this.prevChange = 0;
    this.qp = h.qp;
    const cabac = this.cabac = new Cabac(b, h);
    for (let m = first; m < this.count; m++) {
      const col = m % cols;
      const left = col && m > first ? m - 1 : -1;
      const top = m - cols >= first ? m - cols : -1;
      const ka = left < 0 ? 0 : this.kind[left], kb = top < 0 ? 0 : this.kind[top];
      const skip = !h.isI && cabac.bin(11 + (ka !== SKIP) + (kb !== SKIP));
      if (skip && stationarySkip(this, m, left, top)) {
        // SKIP, cbp, big and motion differences are all zero in the
        // freshly cleared grid. Only filter levels and QP context remain.
        this.prevChange = 0;
        this.quantizers(m, this.qp);
      } else {
        this.x = col * 16;
        this.y = ((m / cols) | 0) * 16;
        this.at = this.y * this.width + this.x;
        this.mb = m;
        this.a = left;
        this.b = top;
        this.c = col + 1 < cols && m - cols + 1 >= first ? m - cols + 1 : -1;
        this.d = col && m - cols - 1 >= first ? m - cols - 1 : -1;
        this.macroblock(skip, ka, kb);
      }
      if (cabac.terminate()) {
        // 9.3.3.2.4: the last shifted bit is the stop bit itself.
        b.pos = cabac.pos - 1;
        if (!b.bit()) corrupt('slice stop bit');
        while (b.pos & 7) if (b.bit()) corrupt('slice alignment');
        if ((b.end - b.pos) & 15) corrupt('partial cabac_zero_word');
        // The remaining cabac_zero_words are byte-aligned and complete.
        // Check both bytes of every word without reading individual bits.
        for (; b.pos < b.end; b.pos += 8) if (b.data[b.pos >>> 3]) corrupt('slice trailing bytes');
        this.next = m + 1;
        return;
      }
    }
    corrupt('missing end_of_slice_flag');
  }

  quantizers(m, qp) {
    const p = this.h.p;
    this.qy[m] = qp;
    this.qb[m] = chromaQP[clip(qp + p.cbOffset, 51)];
    this.qr[m] = chromaQP[clip(qp + p.crOffset, 51)];
  }

  macroblock(skip, ka, kb) {
    const h = this.h, m = this.mb, a = this.a, b = this.b;
    const cabac = this.cabac;
    let kind = INTER, pattern = 0, big = 0, change = 0, pred16 = 0;
    const tc = 399 + (a < 0 ? 0 : this.big[a]) + (b < 0 ? 0 : this.big[b]);
    if (skip) {
      kind = SKIP;
      motion(this, 0, 0, 4, 4, 0, true);
    } else {
      let canUse8 = false;
      if (h.isI || cabac.bin(14)) {
        const first = h.isI ? 3 + (ka >= I16) + (kb >= I16) : 17;
        if (!cabac.bin(first)) {
          kind = NXN;
          if (h.p.allow8) big = cabac.bin(tc);
        } else if (cabac.terminate()) {
          kind = PCM;
          pattern = 47;
          this.pcm();
        } else {
          kind = I16;
          if (cabac.bin(h.isI ? 6 : 18)) pattern = 15;
          if (cabac.bin(h.isI ? 7 : 19)) pattern += 16 + 16 * cabac.bin(h.isI ? 8 : 19);
          pred16 = 2 * cabac.bin(h.isI ? 9 : 20) + cabac.bin(h.isI ? 10 : 20);
        }
        if (kind !== PCM) this.intraModes(kind, big);
      } else {
        canUse8 = interPrediction(this);
      }
      if (kind < I16) {
        pattern = cabac.pattern(a < 0 ? 15 : this.cbp[a], b < 0 ? 15 : this.cbp[b]);
        if (canUse8 && h.p.allow8 && (pattern & 15)) big = cabac.bin(tc);
      }
      if (kind !== PCM && (pattern || kind === I16)) {
        change = cabac.qpChange(this.prevChange);
        this.qp = (this.qp + change + 52) % 52;
      }
    }
    this.prevChange = +(change !== 0);
    this.kind[m] = kind;
    this.big[m] = big;
    this.cbp[m] = pattern;
    this.quantizers(m, kind === PCM ? 0 : this.qp);
    if (kind === PCM || (kind < NXN && !pattern)) return;

    if (kind >= NXN) {
      if (kind === I16)
        predict16(this.planes[0], this.words[0], this.at, this.width, pred16, this.left, this.top, this.corner, false);
      const cm = this.chromaMode[m];
      const mode = cm === 0 ? 2 : cm === 2 ? 0 : cm;
      for (let k = 1; k <= 2; k++)
        predict16(this.planes[k], this.words[k], this.at, this.width, mode, this.left, this.top, this.corner, true);
    }
    this.residual(kind, pattern, big);
  }

  pcm() {
    const c = this.cabac, m = this.mb;
    let pos = (c.pos + 7) >>> 3;
    if ((pos + 768) * 8 > c.end) corrupt('short I_PCM');
    if ((c.pos & 7) && (c.data[pos-1] & (255 >> (c.pos & 7)))) corrupt('I_PCM alignment');
    // I_PCM is byte-aligned, but the start of a tile can have any
    // alignment in the NAL. Copy four native words per plane row.
    const data = c.view || (c.view = new DataView(c.data.buffer, c.data.byteOffset, c.data.byteLength));
    for (let k = 0; k < 3; k++) {
      const dst = this.words[k];
      for (let y = 0, j = this.at >> 2; y < 16; y++, j += this.width >> 2) {
        dst[j] = data.getUint32(pos, nativeLE);
        dst[j + 1] = data.getUint32(pos + 4, nativeLE);
        dst[j + 2] = data.getUint32(pos + 8, nativeLE);
        dst[j + 3] = data.getUint32(pos + 12, nativeLE);
        pos += 16;
      }
    }
    this.contextFlags[m] = 65535;
    this.coded.fill(1, 16 * m, 16 * m + 16);
    c.start(pos);
  }

  intraModes(kind, big) {
    const h = this.h, a = this.a, b = this.b, m = this.mb;
    const c = this.cabac, free = !h.p.constrained;
    this.left = a >= 0 && (free || this.kind[a] >= NXN);
    this.top = b >= 0 && (free || this.kind[b] >= NXN);
    this.corner = this.d >= 0 && (free || this.kind[this.d] >= NXN);
    this.right = this.c >= 0 && (free || this.kind[this.c] >= NXN);
    if (kind === NXN) {
      const modes = this.modes;
      for (let k = 0; k < 16; k += big ? 4 : 1) {
        const r = raster[k], j = 16 * m + r;
        let mode = 2;
        if (((r & 3) || this.left) && (r >= 4 || this.top)) {
          const l = r & 3 ? j - 1 : 16 * a + r + 3;
          const t = r >= 4 ? j - 4 : 16 * b + r + 12;
          mode = Math.min(modes[l], modes[t]);
        }
        if (!c.bin(68)) {
          const rem = c.bin(69) + 2 * c.bin(69) + 4 * c.bin(69);
          mode = rem < mode ? rem : rem + 1;
        }
        modes[j] = mode;
        if (big) modes[j + 1] = modes[j + 4] = modes[j + 5] = mode;
      }
    }
    const ctx = 64 + (this.chromaMode[a] > 0) + (this.chromaMode[b] > 0);
    if (c.bin(ctx)) this.chromaMode[m] = c.bin(67) ? 2 + c.bin(67) : 1;
  }

  separateDC(plane, qp, intra) {
    const a = this.a, b = this.b, m = this.mb, c = this.cabac;
    // The last Cr AC position and luma DC share a context flag. They
    // still have independent transform data.
    const bit = 13 + plane;
    const l = a < 0 ? intra : (this.contextFlags[a] >> bit) & 1;
    const t = b < 0 ? intra : (this.contextFlags[b] >> bit) & 1;
    const d = this.dc[plane];
    if (!c.bin((plane ? 97 : 85) + l + 2*t)) {
      d.fill(0);
      return false;
    }
    this.contextFlags[m] |= 1 << bit;
    c.coefficients(plane ? 3 : 0, d, qp);
    transformDC(d, qp);
    return true;
  }

  residual(kind, pattern, big) {
    const m = this.mb, c = this.cabac, intra = +(kind >= NXN);
    const mask = pattern & 15;
    const hasDC = kind === I16 && this.separateDC(0, this.qp, intra);
    if (big) {
      for (let k = 0; k < 4; k++) {
        const r = raster[k * 4], j = m * 16 + r;
        const at = this.at + (r & 3) * 4 + (r & 12) * this.width;
        if (intra) predictSmall(this, at, k, r, 8, this.modes[j]);
        if (mask & (1 << k)) {
          this.coded[j] = this.coded[j+1] = this.coded[j+4] = this.coded[j+5] = 1;
          const last = c.coefficients(5, this.coeff, this.qp);
          if (last) add8(this.planes[0], at, this.width, this.coeff);
          else addConstant(this.planes[0], at, this.width, 8, this.coeff[0]);
        }
      }
    } else if (kind === NXN || hasDC || mask) {
      this.blocks4(0, this.qp, mask, kind, intra);
    }
    // 7.3.5.3: both ChromaDCLevel lists precede either AC list. Each plane
    // has four 8x8 regions, regardless of the luma transform size.
    if (pattern >= 16) {
      const cb = this.separateDC(1, this.qb[m], intra);
      const cr = this.separateDC(2, this.qr[m], intra);
      const ac = pattern >= 32 ? 15 : 0;
      if (cb || ac) this.blocks4(1, this.qb[m], ac, kind, intra);
      if (cr || ac) this.blocks4(2, this.qr[m], ac, kind, intra);
    }
  }

  blocks4(plane, qp, mask, kind, intra) {
    const cat = plane ? 4 : kind === I16 ? 1 : 2;
    const separate = cat !== 2;
    const dst = this.planes[plane], flags = this.coded, dc = this.dc[plane];
    const c = this.cabac, w = this.width, d = this.coeff;
    const a = this.a, b = this.b;
    for (let k = 0; k < 16; k++) {
      const r = raster[k], j = this.mb * 16 + r;
      const at = this.at + (r & 3) * 4 + (r & 12) * w;
      if (kind === NXN && !plane) predictSmall(this, at, k, r, 4, this.modes[j]);
      if (mask & (1 << (k >> 2))) {
        let l, t, pos;
        if (!plane) {
          l = r & 3 ? flags[j - 1] : a < 0 ? intra : flags[16 * a + r + 3];
          t = r >= 4 ? flags[j - 4] : b < 0 ? intra : flags[16 * b + r + 12];
        } else {
          // 6.4.7.4 refers to the original two-column chroma grid.
          // Comparisons indicate overlapping CABAC flags with stride 2.
          // Reconstruction still uses all 4x4 positions. See NOTES.md.
          const map = this.contextFlags;
          pos = (plane - 1) * 4 + ((r >> 2) * 2) + (r & 3);
          l = r & 3 ? (map[this.mb] >> (pos - 1)) & 1 :
              a < 0 ? intra : (map[a] >> (pos + 3)) & 1;
          t = r >= 4 ? (map[this.mb] >> (pos - 2)) & 1 :
              b < 0 ? intra : (map[b] >> (pos + 6)) & 1;
        }
        if (c.bin(85 + 4 * cat + l + 2*t)) {
          if (plane) this.contextFlags[this.mb] |= 1 << pos;
          else flags[j] = 1;
          const last = c.coefficients(cat, d, qp);
          if (separate) d[0] = dc[r];
          if (last) add4(dst, at, w, d);
          else addConstant(dst, at, w, 4, d[0]);
          continue;
        }
      }
      if (separate && dc[r]) addConstant(dst, at, w, 4, dc[r]);
    }
  }
}

// Inter prediction (8.4).
// Partition coordinates here are in 4x4 units. Reference indices are
// decoded for all partitions before any of their vector differences.
function interPrediction(f) {
  const c = f.cabac;
  // The prefix 0 has already been decoded. Table 9-61 gives no bin string
  // for P_8x8ref0 in CABAC. P_8x8 can select reference 0 in each region.
  const type = c.bin(15) ? (c.bin(17) ? 1 : 2) : (c.bin(16) ? 3 : 0);
  const pw = type < 2 ? 4 : 2;
  const ph = type & 1 ? 2 : 4;
  const across = 4 / pw, count = across * (4 / ph);
  let allow8 = true;
  if (type === 3) {
    for (let p = 0; p < 4; p++) {
      const sub = c.bin(21) ? 0 : !c.bin(22) ? 1 : c.bin(23) ? 2 : 3;
      f.sub[p] = sub;
      if (sub !== 0) allow8 = false;
    }
  }
  const refs = f.partRef;
  for (let p = 0; p < count; p++) {
    let ref = 0;
    if (f.h.active > 1) {
      const x = (p % across) * pw, y = ((p / across) | 0) * ph;
      const a = x ? refs[p - 1] : f.ref[16 * f.a + y * 4 + 3];
      const b = y ? refs[p - across] : f.ref[16 * f.b + x + 12];
      if (c.bin(54 + (a > 0) + 2 * (b > 0))) {
        ref = 1;
        if (c.bin(58)) {
          ref = 2;
          while (c.bin(59)) if (++ref >= f.h.active) corrupt('ref_idx_l0');
        }
      }
    }
    if (ref >= f.h.active || !f.list[ref] || !f.list[ref].planes) corrupt('missing reference');
    refs[p] = ref;
  }
  for (let p = 0; p < count; p++) {
    const px = (p % across) * pw, py = ((p / across) | 0) * ph;
    const sub = type === 3 ? f.sub[p] : 0;
    const sw = sub & 2 ? 1 : pw, sh = sub & 1 ? 1 : ph;
    for (let y = py; y < py + ph; y += sh)
      for (let x = px; x < px + pw; x += sw)
        motion(f, x, y, sw, sh, refs[p], false);
  }
  return allow8;
}

function stationarySkip(f, m, left, top) {
  const pic = f.list[0];
  if (!pic || !pic.planes) corrupt('missing skip reference');
  if (pic.planes === f.seed && !f.h.weights) {
    const a = 16 * left + 3, b = 16 * top + 12;
    // A missing or stationary neighbour forces zero motion. This
    // prediction is already present from the initial contiguous copy.
    if (a < 0 || b < 0 || (!f.ref[a] && !f.vx[a] && !f.vy[a]) ||
        (!f.ref[b] && !f.vx[b] && !f.vy[b])) {
      const p = m * 4, r = f.ref32;
      r[p] = r[p+1] = r[p+2] = r[p+3] = 0;
      if (pic.slot) {
        const s = f.slot32;
        s[p] = s[p+1] = s[p+2] = s[p+3] = Math.imul(pic.slot, 0x01010101);
      }
      return true;
    }
  }
  return false;
}

function motionDifference(c, base, values, a, b) {
  const sum = (a < 0 ? 0 : Math.abs(values[a])) + (b < 0 ? 0 : Math.abs(values[b]));
  if (!c.bin(base + (sum < 3 ? 0 : sum > 32 ? 2 : 1))) return 0;
  let v = 1;
  while (v < 9 && c.bin(base + Math.min(6, v + 2))) v++;
  if (v === 9) v += c.suffix(3);
  return c.bypass() ? -v : v;
}

function median(a, b, c) {
  return a > b ? (b >= c ? b : Math.min(a, c)) : (a >= c ? a : Math.min(b, c));
}

function motion(f, x, y, w, h, ref, skip) {
  const j = f.mb * 16 + y * 4 + x;
  const a = x ? j - 1 : 16 * f.a + y * 4 + 3;
  const b = y ? j - 4 : 16 * f.b + x + 12;
  const indices = f.ref, vx = f.vx, vy = f.vy;
  let mx = 0, my = 0;
  const zero = skip && (a < 0 || b < 0 ||
    (indices[a] === 0 && !vx[a] && !vy[a]) || (indices[b] === 0 && !vx[b] && !vy[b]));
  if (!zero) {
    let c = y ? (x + w === 4 ? -1 : j - 4 + w) : x + w === 4 ? 16 * f.c + 12 : b + w;
    // If C is outside this slice or in a later partition, substitute D.
    if (c < 0 || (y && indices[c] < 0)) {
      c = y ? a - 4 : x ? b - 1 : 16 * f.d + 15;
    }
    const ma = indices[a] === ref, mb = indices[b] === ref, mc = indices[c] === ref;
    let pick = -1;
    if (w === 4 && h === 2 && (y ? ma : mb)) pick = y ? a : b;
    else if (h === 4 && w === 2 && (x ? mc : ma)) pick = x ? c : a;
    else if (b < 0 && c < 0) pick = a;
    else if (ma + mb + mc === 1) pick = ma ? a : mb ? b : c;
    if (pick >= 0) {
      mx = vx[pick];
      my = vy[pick];
    } else {
      mx = median(vx[a] | 0, vx[b] | 0, vx[c] | 0);
      my = median(vy[a] | 0, vy[b] | 0, vy[c] | 0);
    }
  }
  const dx = skip ? 0 : motionDifference(f.cabac, 40, f.dx, a, b);
  const dy = skip ? 0 : motionDifference(f.cabac, 47, f.dy, a, b);
  mx += dx;
  my += dy;
  // Annex A.3.1a and Table A-1, in quarter samples at the largest level.
  if (mx < -8192 || mx > 8191 || my < -2048 || my > 2047) corrupt('motion vector');
  const picture = f.list[ref];
  const ready = !(mx | my) && picture.planes === f.seed && !f.h.weights;
  if (skip && ready) {
    // Other motion and difference arrays start at zero.
    const p = j >> 2, r = f.ref32;
    r[p] = r[p+1] = r[p+2] = r[p+3] = 0;
    if (picture.slot) {
      const s = f.slot32;
      s[p] = s[p+1] = s[p+2] = s[p+3] = Math.imul(picture.slot, 0x01010101);
    }
    return;
  }
  for (let r = 0; r < h; r++) {
    for (let i = j + 4*r; i < j + 4*r + w; i++) {
      indices[i] = ref;
      f.slot[i] = picture.slot;
      vx[i] = mx;
      vy[i] = my;
      f.dx[i] = dx;
      f.dy[i] = dy;
    }
  }
  if (!ready) compensate(f, picture.planes, ref, f.x + x*4, f.y + y*4, w*4, h*4, mx, my);
}

// Equations 8-184..205. Leave horizontal results unrounded for the
// second six-tap pass at the half-sample position j.
function six(src, i, d) {
  return src[i - 2*d] + src[i + 3*d] - 5 * (src[i - d] + src[i + 2*d]) +
         20 * (src[i] + src[i + d]);
}

function lumaFraction(dst, out, w, src, base, step, nx, ny, fx, fy, temp) {
  if (!fx || !fy) {
    const d = fx ? 1 : step, frac = fx + fy;
    const near = frac === 3 ? d : 0;
    for (let y = 0; y < ny; y++, out += w, base += step) {
      for (let x = 0; x < nx; x++) {
        const half = sample((six(src, base + x, d) + 16) >> 5);
        dst[out + x] = frac === 2 ? half : (half + src[base + x + near] + 1) >> 1;
      }
    }
  } else if (fx & fy & 1) {
    const down = fy === 3 ? step : 0, right = fx === 3 ? 1 : 0;
    for (let y = 0; y < ny; y++, out += w, base += step) {
      for (let x = 0; x < nx; x++) {
        const h = sample((six(src, base + x + down, 1) + 16) >> 5);
        const v = sample((six(src, base + x + right, step) + 16) >> 5);
        dst[out + x] = (h + v + 1) >> 1;
      }
    }
  } else {
    let k = 0;
    for (let y = -2; y < ny + 3; y++) {
      const row = base + y * step;
      for (let x = 0; x < nx; x++) temp[k++] = six(src, row + x, 1);
    }
    k = 2 * nx;
    for (let y = 0; y < ny; y++, out += w, base += step) {
      for (let x = 0; x < nx; x++, k++) {
        const j = sample((six(temp, k, nx) + 512) >> 10);
        if (fy !== 2) {
          const h = sample((temp[fy === 1 ? k : k + nx] + 16) >> 5);
          dst[out + x] = (j + h + 1) >> 1;
        } else if (fx !== 2) {
          const v = sample((six(src, base + x + (fx >> 1), step) + 16) >> 5);
          dst[out + x] = (j + v + 1) >> 1;
        } else dst[out + x] = j;
      }
    }
  }
}

// FRExt 8-183e..h doubles the fractions in 8-214. Cancel a factor
// of four in all weights, in the rounding constant and in the divisor.
function chromaFraction(dst, out, w, src, base, step, nx, ny, fx, fy) {
  const a = (4-fx)*(4-fy), b = fx*(4-fy), c = (4-fx)*fy, d = fx*fy;
  for (let y = 0; y < ny; y++, out += w, base += step) {
    for (let x = 0; x < nx; x++) {
      const i = base + x;
      dst[out+x] = (a*src[i] + b*src[i+1] + c*src[i+step] + d*src[i+step+1] + 8) >> 4;
    }
  }
}

const little = new Uint8Array(Uint32Array.of(1).buffer)[0] === 1;
function blockViews(planes) {
  return planes.views || (planes.views = planes.map(p => new DataView(p.buffer, p.byteOffset, p.byteLength)));
}
// The filters of a kernel only read their own memory. Copy the block of
// the reference with its margin there, in rows of whole words.
function stage(words, src, at, w, wide, rows) {
  for (let y = 0, p = 0; y < rows; y++, at += w)
    for (let q = at, end = p + wide; p < end; p++, q += 4) words[p] = src.getUint32(q, little);
}

function compensate(f, planes, ref, x0, y0, nx, ny, mx, my) {
  const w = f.width, h = f.height;
  const fx = mx & 3, fy = my & 3;
  const sx = x0 + (mx >> 2), sy = y0 + (my >> 2);
  const out = y0 * w + x0;
  const weights = f.h.weights;
  if (!(fx | fy) && !weights && sx >= 0 && sy >= 0 && sx + nx <= w && sy + ny <= h) {
    // A destination partition always starts on a word boundary. An
    // integral motion vector can point to any byte in the reference.
    const views = blockViews(planes);
    for (let k = 0; k < 3; k++) {
      const dst = f.words[k], src = views[k];
      for (let y = 0, p = out >> 2, q = sy * w + sx; y < ny; y++, p += w >> 2, q += w) {
        dst[p] = src.getUint32(q, little);
        if (nx >= 8) dst[p + 1] = src.getUint32(q + 4, little);
        if (nx === 16) {
          dst[p + 2] = src.getUint32(q + 8, little);
          dst[p + 3] = src.getUint32(q + 12, little);
        }
      }
    }
    return;
  }
  for (let k = 0; k < 3; k++) {
    const dst = f.planes[k], kernel = fx | fy ? f.kernel : null;
    let src = planes[k], step = w, base = sy * w + sx;
    const before = !k && (fx || fy) ? 2 : 0;
    const after = fx || fy ? before + 1 : 0;
    const wide = (nx + before + after + 3) >> 2;
    if (kernel && sx >= before && sy >= before && sx - before + 4 * wide <= w && sy + ny + after <= h) {
      stage(f.padWords, blockViews(planes)[k], base - before * (w + 1), w, wide, ny + before + after);
      step = 4 * wide;
      base = before * (step + 1);
    } else if (kernel || sx < before || sy < before || sx + nx + after > w || sy + ny + after > h) {
      // Replicate picture edges in a small local rectangle. Clip each tap
      // coordinate independently, including for vectors far off screen.
      const pad = f.pad;
      step = nx + before + after;
      base = before * (step + 1);
      let p = 0;
      for (let y = -before; y < ny + after; y++) {
        const row = clip(sy + y, h - 1) * w;
        for (let x = -before; x < nx + after; x++)
          pad[p++] = src[row + clip(sx + x, w - 1)];
      }
      src = pad;
    }
    if (!(fx | fy)) {
      for (let y = 0, j = out; y < ny; y++, j += w, base += step)
        for (let x = 0; x < nx; x++) dst[j + x] = src[base + x];
    } else if (kernel) {
      const from = f.pad.byteOffset + base, to = k * dst.length + out;
      if (k) kernel.chroma(to, w, from, step, nx, ny, fx, fy);
      else kernel.luma(to, w, from, step, nx, ny, fx, fy, f.pad.byteOffset + 512);
    } else if (!k) {
      lumaFraction(dst, out, w, src, base, step, nx, ny, fx, fy, f.half);
    } else {
      chromaFraction(dst, out, w, src, base, step, nx, ny, fx, fy);
    }
    if (weights) {
      const p = ref * 9 + k * 3;
      const shift = weights[p], weight = weights[p+1], offset = weights[p+2];
      const round = (1 << shift) >> 1;
      for (let y = 0, j = out; y < ny; y++, j += w)
        for (let i = j; i < j + nx; i++) dst[i] = sample(((dst[i] * weight + round) >> shift) + offset);
    }
  }
}

// Deblocking (8.7). Build commands in exactly the original edge order.
// A horizontal boundary may touch the preceding four rows. Copy those
// back with this stripe before advancing. No second full picture buffer.
// The SPS dimension check limits a row to 543 macroblocks. Thus the
// stripe fits in 173760 bytes and eight commands per MB in 86880 bytes.
function kernel() {
  // Rebuild with node scripts/vdr_review/wasm/build.js. No fetch, dynamic JS, or shared memory.
  const encoded = /* wasm:base64 */ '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';
  const code = typeof Uint8Array.fromBase64 === 'function' ? Uint8Array.fromBase64(encoded)
    : typeof Buffer !== 'undefined' ? Buffer.from(encoded, 'base64')
    : Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
  return new WebAssembly.Module(code);
}
const moduleCode = kernel();
function allocateKernel(pages) {
  const memory = new WebAssembly.Memory({initial:pages, maximum:pages});
  return new WebAssembly.Instance(moduleCode, {env:{memory}}).exports;
}
const wasm = allocateKernel(5), arena = wasm.memory.buffer;
const stripe = new Uint8Array(arena, 0, 174080);
const limits = new Uint8Array(arena, 284000, 52 * 4);
// Share the stripe area during entropy decoding. No deblocking runs
// until the final slice of this picture has returned.
const staged = new Uint8Array(arena, 0, 262144), contexts = new Uint8Array(arena, 262144, 460);
const registers = new Int32Array(arena, 262608, 3), coefficients = new Int32Array(arena, 262688, 64);
const smallCoefficients = coefficients.subarray(0, 16);
const steps = new Int32Array(arena, 263168, 128 * 4), scans = new Int32Array(arena, 265216, 6 * 64);
for (let s = 0; s < 128; s++) for (let k = 0; k < 4; k++) {
  steps[s*4+k] = rangeTabLPS[((s & 126) << 1) + k] | (afterLPS[s] << 8) | (afterMPS[s] << 16);
}
for (let cat = 0; cat < 6; cat++) {
  const big = cat === 5, ac = +(cat === 1 || cat === 4), scan = big ? scan8 : scan4;
  for (let j = 0; j < scan.length - ac; j++) {
    const inc = big ? sig8[j] : cat === 3 ? Math.min(j >> 2, 2) : j;
    scans[cat*64+j] = (sigBase[cat] + inc) | ((lastBase[cat] + (big ? last8[j] : inc)) << 10)
      | (scan[j + ac] << 20);
  }
}
new Int32Array(arena, 266752, scale4.length).set(scale4);
new Int32Array(arena, 270080, scale8.length).set(scale8);
for (let j = 0; j < 52; j++) {
  for (let k = 1; k <= 3; k++) limits[4*j+k] = tc0[52*(k-1)+j];
}
const commands = new Int32Array(arena, 174592), paramCache = [];
function thresholds(h) {
  const key = (h.offA + 12) * 13 + ((h.offB + 12) >> 1);
  if (paramCache[key]) return paramCache[key];
  const tab = new Int32Array(52);
  for (let qp = 0; qp <= 51; qp++) {
    const ia = clip(qp + h.offA, 51);
    const a = alpha[ia], b = beta[clip(qp + h.offB, 51)];
    if (a && b) tab[qp] = a | (b << 8) | (ia << 18);
  }
  return paramCache[key] = tab;
}

function sameSkip(f, m, p) {
  if (f.kind[p] !== SKIP) return false;
  const i = m * 16, j = p * 16;
  return f.slot[i] === f.slot[j] && Math.abs(f.vx[i] - f.vx[j]) < 4 &&
         Math.abs(f.vy[i] - f.vy[j]) < 4;
}

function deblock(f) {
  const w = f.width, cols = f.cols;
  let slice = 0, h = f.slices[0], tab = thresholds(h);
  const direct = f.planes.filterInPlace, size = w * f.height;
  const decoder = direct || wasm, cmd = direct ? f.planes.commands : commands;
  const luma = decoder.run8, chroma = decoder.run4;
  for (let first = 0; first < f.count; first += cols) {
    let ptr = 0;
    for (let mx = 0; mx < cols; mx++) {
      const m = first + mx;
      if (slice + 1 < f.slices.length && m === f.slices[slice+1].first) {
        h = f.slices[++slice];
        tab = thresholds(h);
      }
      if (h.disable === 1) continue;
      const skip = f.kind[m] === SKIP;
      if (skip && (!mx || sameSkip(f, m, m-1)) && (m < cols || sameSkip(f, m, m-cols))) continue;
      const at = mx * 16 + 4 * w;
      for (let dir = 0; dir < 2; dir++) {
        const d = dir ? w : 1;
        const acrossBlocks = dir ? 4 : 1, alongBlocks = dir ? 1 : 4;
        const other = dir ? m - cols : mx ? m - 1 : -1;
        const external = other >= 0 && (h.disable !== 2 || other >= h.first);
        for (let edge = external ? 0 : 1; edge < (skip ? 1 : 4); edge++) {
          const p = edge ? m : other;
          let strengths = 0;
          if (f.kind[m] >= NXN || f.kind[p] >= NXN) {
            strengths = edge ? 0x03030303 : 0x04040404;
          } else {
            let j = m * 16 + edge * acrossBlocks;
            let i = p * 16 + ((edge + 3) & 3) * acrossBlocks;
            for (let part = 0; part < 4; part++, i += alongBlocks, j += alongBlocks) {
              const bs = (f.coded[i] | f.coded[j]) ? 2 :
                +(f.slot[i] !== f.slot[j] || Math.abs(f.vx[i] - f.vx[j]) >= 4 ||
                  Math.abs(f.vy[i] - f.vy[j]) >= 4);
              strengths |= bs << (8 * part);
            }
            if (!strengths) continue;
          }
          const y = (edge & 1) && f.big[m] ? 0 : tab[(f.qy[p] + f.qy[m] + 1) >> 1];
          const cb = tab[(f.qb[p] + f.qb[m] + 1) >> 1];
          const cr = tab[(f.qr[p] + f.qr[m] + 1) >> 1];
          if (!(y | cb | cr)) continue;
          cmd[ptr++] = (at + edge * 4 * d) | (dir ? 0 : 0x80000000);
          cmd[ptr++] = strengths;
          cmd[ptr++] = y; cmd[ptr++] = cb; cmd[ptr++] = cr;
        }
      }
    }
    if (!ptr) continue;
    const start = first * 256 - 4 * w, from = Math.max(0, start);
    const end = cmd.byteOffset + 4 * ptr;
    if (direct) {
      luma(w, cmd.byteOffset, end, 8, start, 3*size);
      chroma(w, cmd.byteOffset, end, 12, size + start, 3*size);
      chroma(w, cmd.byteOffset, end, 16, 2*size + start, 3*size);
      continue;
    }
    for (let k = 0; k < 3; k++) {
      const plane = f.planes[k];
      stripe.set(plane.subarray(from, start + 20*w), from - start);
      (k ? chroma : luma)(w, cmd.byteOffset, end, 8 + k*4, 0, limits.byteOffset);
      plane.set(stripe.subarray(from - start, 20*w), from);
    }
  }
}

// Output and public interface.
function outputPlane(src, s, borrow) {
  if (s.width === s.outWidth && s.height === s.outHeight)
    return borrow || src.byteLength === src.buffer.byteLength ? src : src.slice();
  const dst = new Uint8Array(s.outWidth * s.outHeight);
  for (let y = 0; y < s.outHeight; y++) {
    const row = (s.top + y) * s.width + s.left;
    dst.set(src.subarray(row, row + s.outWidth), y * s.outWidth);
  }
  return dst;
}

// MIT. Only the worker may opt into advancing over pictures that have
// no consumer. The ordinary decoder always publishes independent planes.
function createDecoder() { return buildDecoder(false); }
function createWorkerDecoder() { return buildDecoder(true); }
function buildDecoder(worker) {
  let sequences = [], parameters = [];
  let refs = new References();
  let frame = null, spare = null, recycled = null;

  // Only complete pictures can be restart points. Parameter sets are
  // immutable once read, whereas marking changes reference metadata and
  // recycling a retired picture overwrites its planes. Save private copies
  // of the pixels once. On restore copy only the mutable metadata and
  // mark the planes read-only until they leave the reference list.
  function copyReferences(source, saving) {
    const copy = Object.assign(new References(), source);
    copy.frames = source.frames.map(f => ({
      ...f, saved: true, planes: saving && f.planes ? f.planes.map(p => p.slice()) : f.planes
    }));
    return copy;
  }
  function checkpoint(limit) {
    if (frame) return null;
    let bytes = 0;
    for (const f of refs.frames) if (f.planes) for (const p of f.planes) bytes += p.byteLength;
    if (bytes > limit) return null;
    return { bytes, sequences: sequences.slice(), parameters: parameters.slice(), refs: copyReferences(refs, true) };
  }
  function resume(state) {
    // A rewind retires the entire current prediction window. Reuse
    // private filter memories while the restored read-only references
    // slide out. These buffers were never published or checkpointed.
    recycled = [];
    for (const f of refs.frames)
      if (!f.saved && f.planes?.filterInPlace) recycled.push(f.planes);
    if (spare?.filterInPlace) recycled.push(spare);
    frame = spare = null;
    sequences = state.sequences.slice();
    parameters = state.parameters.slice();
    refs = copyReferences(state.refs, false);
  }

  function picture(planes, { s, idr, isI, frameNum }, poc, borrow) {
    return { width: s.outWidth, height: s.outHeight,
      y: outputPlane(planes[0], s, borrow), cb: outputPlane(planes[1], s, borrow), cr: outputPlane(planes[2], s, borrow),
      idr, sliceType: isI ? 'I' : 'P', frameNum, poc };
  }

  // Borrow only a previously verified picture for immediate BMP conversion.
  // Its ordinal is independent of gaps, frame number wrap and IDR resets.
  function retained(index, state) {
    for (const f of (state ? state.refs : refs).frames)
      if (f.display && f.display.index === index) return picture(f.planes, f.display, f.display.poc, true);
    return null;
  }

  function processNal(nal, hidden, borrow) {
    if (!nal || !nal.length) corrupt('empty NAL unit');
    const header = nal[0], type = header & 31;
    if (type !== 1 && type !== 5 && type !== 7 && type !== 8) return [];
    if (header & 128) corrupt('forbidden_zero_bit');
    if ((type === 7 || type === 8) && !(header & 96)) corrupt('non-reference parameter set');
    if (nal.length > 0x1fffffff) corrupt('NAL size');
    const b = new Bits(nal);
    if (type === 7) {
      const s = readSPS(b);
      sequences[s.id] = s;
      return [];
    }
    if (type === 8) {
      const p = readPPS(b);
      parameters[p.id] = p;
      return [];
    }
    const h = readSlice(b, header, sequences, parameters);
    let list;
    if (!frame) {
      if (h.first) unsupported('ASO (first slice out of order)');
      const poc = refs.begin(h);
      list = refs.list(h);
      if (recycled) {
        if (spare || !(hidden || borrow) || !recycled.length) recycled = null;
        else spare = recycled.pop();
      }
      frame = new Frame(h, poc, list, spare, hidden || borrow);
      spare = null;
    } else {
      const start = frame.header;
      if (start.frameNum !== h.frameNum || start.p !== h.p || start.s !== h.s ||
          start.idrId !== h.idrId || start.lsb !== h.lsb || start.bottom !== h.bottom ||
          start.reference !== h.reference) corrupt('incomplete picture');
      if (h.first !== frame.next) unsupported('ASO (nonconsecutive slices)');
      if (!sameMarking(start, h)) corrupt('inconsistent reference marking');
      list = refs.list(h);
    }
    frame.slice(h, b, list);
    if (frame.next !== frame.count) return [];

    // In this I/P subset pictures are output in decoding order. Filtering
    // finishes before reference marking and publication of the planes.
    const done = frame, first = done.header, s = first.s;
    frame = null;
    deblock(done);
    if (done.grid.length <= 1048576) spareGrid = done.grid;
    const planes = done.planes;
    spare = refs.mark(first, planes, hidden || borrow || !!planes.filterInPlace);
    if (!hidden && !borrow) spare = null;
    if (worker) {
      if (first.reference) {
        const { idr, isI, frameNum } = first;
        refs.frames.at(-1).display = { index: refs.count, s, idr, isI, frameNum, poc: done.poc };
      }
      refs.count++;
    }
    return [hidden ? null : picture(planes, first, done.poc, borrow)];
  }

  // A failed slice can leave partial CABAC, prediction and marking state.
  // Keep the parameter sets so decoding can restart at a complete IDR.
  function discardPictureState() {
    frame = spare = recycled = null;
    refs = new References();
  }

  // The worker converts borrowed planes to an independent BMP before it
  // decodes another NAL. Public pictures remain independently transferable.
  function decodeNal(nal, hidden = false, borrow = false) {
    try {
      return processNal(nal, worker && hidden, worker && borrow);
    } catch (err) {
      discardPictureState();
      throw err;
    }
  }

  function flush() {
    if (frame) {
      discardPictureState();
      corrupt('incomplete picture at end of stream');
    }
    return [];
  }

  return worker ? { decodeNal, flush, checkpoint, resume, retained } : { decodeNal, flush };
}

return { splitAnnexB, createDecoder, createWorkerDecoder };
});
