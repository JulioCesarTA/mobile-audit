// Las pruebas no muestran los mensajes del Logger de NestJS (solo ensucian la salida de Jest).
import { Logger } from '@nestjs/common';

Logger.overrideLogger(false);
