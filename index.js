const express = require('express');
const http = require('http');
const rateLimit = require('express-rate-limit');
const { RateLimiterMemory } = require('rate-limiter-flexible');
const jwt = require('jsonwebtoken');

const authenticatedRuta = require('./routes/authenticated');
const loginRuta = require('./routes/login');
const registerRuta = require('./routes/register');

require('dotenv').config();

const app = express();
const server = http.createServer(app);

const MAX_FILE_SIZE = 50 * 1024 * 1024;
const MAX_FILE_SIZE_B64 = Math.ceil(MAX_FILE_SIZE * 1.37);

const io = require('socket.io')(server, {
  cors: { origin: '*' },
  maxHttpBufferSize: MAX_FILE_SIZE_B64,
});

const socketLimiter = new RateLimiterMemory({
  points: 5,
  duration: 60,
});

const limiter = rateLimit({
  windowMs: 60 * 1000,
  max: 5,
  message: 'Has excedido el límite de peticiones. Por favor, inténtalo de nuevo más tarde.'
});

app.set('view engine', 'pug');
app.use(express.json({ limit: '70mb' }));
app.use(express.urlencoded({ extended: true, limit: '70mb' }));
app.use('/public', express.static('public'));
app.use('/views', express.static('views'));

app.use('/login', limiter);
app.use('/register', limiter);
app.use('/', loginRuta);
app.use('/', registerRuta);
app.use('/', authenticatedRuta);

app.get('/', (req, res) => {
  res.sendFile(__dirname + '/public/index.html');
});

app.get('*', (req, res) => {
  res.sendFile(__dirname + '/public/index.html');
});

const isValidUploadPayload = (data) => {
  if (!data || typeof data !== 'object') return false;
  if (!data.id || !data.n || !data.a || !data.token) return false;

  const isTextPayload = typeof data.a === 'string';
  const payloadSize = isTextPayload ? Buffer.byteLength(data.a, 'utf8') : data.a?.size;
  if (!payloadSize || payloadSize > MAX_FILE_SIZE_B64) return false;

  return typeof data.id === 'string' && typeof data.n === 'string';
};

const verifySocketToken = (token) => {
  try {
    return jwt.verify(token, process.env.JWT_TOKEN);
  } catch {
    return null;
  }
};

io.on('connection', (socket) => {
  socket.on('archivo', async (data) => {
    try {
      await socketLimiter.consume(socket.handshake.address);

      if (!isValidUploadPayload(data)) {
        return socket.emit('error_archivo', {
          error: 'Archivo demasiado grande o inválido',
          maxSizeMb: Math.floor(MAX_FILE_SIZE / (1024 * 1024))
        });
      }

      const decoded = verifySocketToken(data.token);
      if (!decoded?.usuario) {
        return socket.emit('error_archivo', { error: 'Token inválido o expirado' });
      }

      io.emit(data.id, {
        nombre: data.n,
        archivo: data.a,
      });
    } catch (error) {
      if (error?.remainingPoints === 0 || error?.msBeforeNext) {
        socket.emit('error_archivo', { error: 'Límite de envíos alcanzado. Inténtalo de nuevo en un minuto.' });
      } else {
        console.error('Error al procesar archivo:', error);
        socket.emit('error_archivo', { error: 'No se pudo procesar el archivo' });
      }
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Servidor escuchando en el puerto: ${PORT}`);
});
