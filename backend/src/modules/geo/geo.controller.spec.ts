import type { INestApplication } from '@nestjs/common';
import { HttpException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { GeoController } from './geo.controller.js';
import { GeocoderService } from './geocoder.service.js';
import { PincodeService } from './pincode.service.js';

describe('GET /geo/pincodes/:pincode (controller)', () => {
  let app: INestApplication;
  const lookup = vi.fn();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [GeoController],
      providers: [
        { provide: GeocoderService, useValue: {} },
        { provide: PincodeService, useValue: { lookup } },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });
  afterAll(() => app.close());
  beforeEach(() => lookup.mockReset());

  it.each(['41100', '4110011', '011001', 'abcdef', '41100a', '411 01', '%20411001'])(
    'rejects %s with 400 VALIDATION_ERROR and never calls the service',
    async (pin) => {
      const res = await request(app.getHttpServer()).get(`/geo/pincodes/${pin}`);
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ code: 'VALIDATION_ERROR' });
      expect(lookup).not.toHaveBeenCalled();
    },
  );

  it('passes a valid PIN to the service and returns its answer', async () => {
    const body = {
      pincode: '411001',
      state: 'Maharashtra',
      district: 'Pune',
      places: ['Camp', 'Pune'],
      source: 'indiapost',
    };
    lookup.mockResolvedValueOnce(body);
    const res = await request(app.getHttpServer()).get('/geo/pincodes/411001');
    expect(res.status).toBe(200);
    expect(res.body).toEqual(body);
    expect(lookup).toHaveBeenCalledWith('411001');
  });

  it('propagates the service error status and code', async () => {
    lookup.mockRejectedValueOnce(
      new HttpException({ code: 'PINCODE_NOT_FOUND', message: 'No such PIN code' }, 404),
    );
    const res = await request(app.getHttpServer()).get('/geo/pincodes/999999');
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ code: 'PINCODE_NOT_FOUND' });
  });
});
