import { TestBed } from '@angular/core/testing';
import { SaveConverterComponent } from './save-converter.component';
import { SaveConverterService } from './save-converter.service';
import { ConvertSaveResponse, SaveSourceInspection } from './save-converter.model';

describe('SaveConverterComponent', () => {
  let serviceSpy: jasmine.SpyObj<SaveConverterService>;

  beforeEach(async () => {
    serviceSpy = jasmine.createSpyObj<SaveConverterService>(
      'SaveConverterService',
      ['pickSaveFile', 'inspectFile', 'convertSaves', 'showItemInFolder', 'openGtaSaMap', 'getPathForDroppedFile'],
      { isDesktopSupported: true }
    );

    await TestBed.configureTestingModule({
      imports: [SaveConverterComponent],
      providers: [{ provide: SaveConverterService, useValue: serviceSpy }]
    }).compileComponents();
  });

  it('deve criar o componente e inspecionar imagem .ps2 selecionando slots NTSC-U por padrão', async () => {
    const mockInspection: SaveSourceInspection = {
      ok: true,
      sourcePath: 'C:\\Saves\\Mcd001.ps2',
      sourceDir: 'C:\\Saves',
      sourceFileName: 'Mcd001.ps2',
      sourceKind: 'ps2-mc',
      slots: [
        {
          id: 'BASLUS-20946::6  Military Service.b',
          slot: 6,
          folderName: 'BASLUS-20946',
          region: 'NTSC-U',
          originalName: '6  Military Service.b',
          targetFileName: 'GTASAsf6.b',
          sizeBytes: 202752,
          versionIdHex: '0x641DDC4C',
          status: 'ready-ps2-ntscu',
          statusMessage: 'Pronto para conversão.',
          canConvert: true,
          selectedByDefault: true,
          targetExists: false,
          sameAsSource: false
        }
      ]
    };

    serviceSpy.pickSaveFile.and.resolveTo('C:\\Saves\\Mcd001.ps2');
    serviceSpy.inspectFile.and.resolveTo(mockInspection);

    const fixture = TestBed.createComponent(SaveConverterComponent);
    const component = fixture.componentInstance;

    await component.selectFile();
    fixture.detectChanges();

    expect(component.selectedSlotIds()).toEqual(['BASLUS-20946::6  Military Service.b']);
    expect(fixture.nativeElement.textContent).toContain('C:\\Saves');
    expect(fixture.nativeElement.textContent).toContain('6  Military Service.b');
  });

  it('deve exibir resultado após converter saves selecionados', async () => {
    const mockInspection: SaveSourceInspection = {
      ok: true,
      sourcePath: 'C:\\Saves\\Mcd001.ps2',
      sourceDir: 'C:\\Saves',
      sourceFileName: 'Mcd001.ps2',
      sourceKind: 'ps2-mc',
      slots: [
        {
          id: 'slot6',
          slot: 6,
          folderName: 'BASLUS-20946',
          region: 'NTSC-U',
          originalName: '6  Military Service.b',
          targetFileName: 'GTASAsf6.b',
          sizeBytes: 202752,
          versionIdHex: '0x641DDC4C',
          status: 'ready-ps2-ntscu',
          statusMessage: 'Pronto.',
          canConvert: true,
          selectedByDefault: true,
          targetExists: false,
          sameAsSource: false
        }
      ]
    };

    const mockResponse: ConvertSaveResponse = {
      ok: true,
      sourceDir: 'C:\\Saves',
      results: [
        {
          id: 'slot6',
          slot: 6,
          originalName: '6  Military Service.b',
          outputFileName: 'GTASAsf6.b',
          outputPath: 'C:\\Saves\\GTASAsf6.b',
          ok: true,
          alreadyPcFormat: false,
          overwritten: false,
          usedSuffix: false,
          message: 'Convertido com sucesso.'
        }
      ]
    };

    serviceSpy.inspectFile.and.resolveTo(mockInspection);
    serviceSpy.convertSaves.and.resolveTo(mockResponse);

    const fixture = TestBed.createComponent(SaveConverterComponent);
    const component = fixture.componentInstance;

    await component.loadAndInspectPath('C:\\Saves\\Mcd001.ps2');
    await component.convertSelected();
    fixture.detectChanges();

    expect(serviceSpy.convertSaves).toHaveBeenCalledWith({
      sourcePath: 'C:\\Saves\\Mcd001.ps2',
      selectedSlotIds: ['slot6'],
      overwriteExisting: false,
      overrideSlotForStandalone: undefined
    });
    expect(fixture.nativeElement.textContent).toContain('C:\\Saves\\GTASAsf6.b');
  });
});

